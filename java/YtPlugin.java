package com.venturas.vm;

import android.app.Activity;
import android.content.ContentValues;
import android.content.Intent;
import android.provider.DocumentsContract;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.annotation.ActivityCallback;
import android.net.Uri;
import android.provider.MediaStore;
import com.getcapacitor.*;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.yausername.ffmpeg.FFmpeg;
import com.yausername.youtubedl_android.*;
import java.io.*;
import java.net.*;
import java.nio.file.Files;
import java.util.*;
import java.util.concurrent.*;
import org.json.JSONObject;

@CapacitorPlugin(name = "Yt")
public class YtPlugin extends Plugin {
  private final ExecutorService fila = Executors.newCachedThreadPool();
  private final Map<String, PluginCall> fontes = new ConcurrentHashMap<>();
  private ServerSocket servidor;
  private boolean pronto;

  interface Tarefa { JSObject rodar() throws Exception; }

  private void executar(PluginCall call, Tarefa t) {
    fila.execute(() -> {
      try { iniciar(); call.resolve(t.rodar()); }
      catch (Exception e) { call.reject(e.getMessage(), e); }
    });
  }

  private synchronized void iniciar() throws Exception {
    if (pronto) return;
    System.setProperty("java.net.preferIPv4Stack", "true");
    YoutubeDL.getInstance().init(getContext());
    FFmpeg.getInstance().init(getContext());
    pronto = true;
  }

  private YoutubeDLRequest pedido(PluginCall call) throws Exception {
    YoutubeDLRequest r = new YoutubeDLRequest(call.getString("url"));
    for (Object a : call.getArray("args").toList()) r.addOption((String) a);
    return r;
  }

  @PluginMethod public void run(PluginCall call) {
    executar(call, () -> new JSObject().put("out", YoutubeDL.getInstance().execute(pedido(call)).getOut()));
  }

  @PluginMethod public void download(PluginCall call) {
    executar(call, () -> {
      File pasta = Files.createTempDirectory(getContext().getCacheDir().toPath(), "dl").toFile();
      YoutubeDLRequest r = pedido(call);
      String nome = call.getString("nome").replaceAll("[\\\\/:*?\"<>|%]", "");
      r.addOption("-o", new File(pasta, nome + ".%(ext)s").getPath());
      File json = null;
      String dados = call.getString("dados");
      if (dados != null) {
        json = new File(getContext().getCacheDir(), UUID.randomUUID() + ".info.json");
        Files.write(json.toPath(), dados.getBytes("UTF-8"));
        r = new YoutubeDLRequest(Collections.emptyList());
        for (Object a : call.getArray("args").toList()) r.addOption((String) a);
        r.addOption("--load-info-json", json.getPath());
        r.addOption("-o", new File(pasta, nome + ".%(ext)s").getPath());
      }
      YoutubeDL.getInstance().execute(r, null, (p, eta, linha) -> {
        notifyListeners("progresso", new JSObject().put("p", p));
        return kotlin.Unit.INSTANCE;
      });
      for (File f : pasta.listFiles()) {
        ContentValues v = new ContentValues();
        v.put(MediaStore.Downloads.DISPLAY_NAME, f.getName());
        Uri uri;
        String destino = call.getString("pasta");
        if (destino == null) uri = getContext().getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
        else {
          Uri arvore = Uri.parse(destino);
          Uri dir = DocumentsContract.buildDocumentUriUsingTree(arvore, DocumentsContract.getTreeDocumentId(arvore));
          uri = DocumentsContract.createDocument(getContext().getContentResolver(), dir, "application/octet-stream", f.getName());
        }
        try (OutputStream o = getContext().getContentResolver().openOutputStream(uri)) { Files.copy(f.toPath(), o); }
        f.delete();
      }
      pasta.delete();
      if (json != null) json.delete();
      return new JSObject();
    });
  }

  @PluginMethod public void escolherPasta(PluginCall call) {
    startActivityForResult(call, new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE), "pastaEscolhida");
  }

  @ActivityCallback private void pastaEscolhida(PluginCall call, ActivityResult r) {
    if (call == null) return;
    if (r.getResultCode() != Activity.RESULT_OK) { call.reject("cancelado"); return; }
    Uri u = r.getData().getData();
    getContext().getContentResolver().takePersistableUriPermission(u,
        Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
    call.resolve(new JSObject().put("uri", u.toString()).put("nome", u.getLastPathSegment()));
  }

  @PluginMethod public void versao(PluginCall call) {
    executar(call, () -> new JSObject().put("versao", YoutubeDL.getInstance().version(getContext())));
  }

  @PluginMethod public void atualizar(PluginCall call) {
    executar(call, () -> {
      YoutubeDL.getInstance().updateYoutubeDL(getContext(), YoutubeDL.UpdateChannel._STABLE);
      return new JSObject();
    });
  }

  @PluginMethod public void limparCache(PluginCall call) {
    executar(call, () -> {
      YoutubeDL.getInstance().execute(new YoutubeDLRequest(Collections.emptyList()).addOption("--rm-cache-dir"));
      return new JSObject();
    });
  }

  // servidor local: mesma ideia do streamProxy.js
  @PluginMethod public synchronized void proxy(PluginCall call) {
    try {
      if (servidor == null) {
        servidor = new ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"));
        fila.execute(() -> {
          while (true) {
            try { Socket s = servidor.accept(); fila.execute(() -> atender(s)); }
            catch (IOException e) { return; }
          }
        });
      }
      String id = UUID.randomUUID().toString();
      fontes.put(id, call);
      call.resolve(new JSObject().put("url", "http://127.0.0.1:" + servidor.getLocalPort() + "/" + id));
    } catch (IOException e) { call.reject(e.getMessage()); }
  }

  private void atender(Socket s) {
    try (s) {
      BufferedReader in = new BufferedReader(new InputStreamReader(s.getInputStream()));
      String id = in.readLine().split(" ")[1].substring(1);
      long ini = 0;
      for (String l; (l = in.readLine()) != null && !l.isEmpty();)
        if (l.toLowerCase().startsWith("range:")) ini = Long.parseLong(l.split("=")[1].split("-")[0]);
      PluginCall fonte = fontes.get(id);
      JSONObject h = fonte.getObject("headers");
      HttpURLConnection c = null;
      int status = 403;
      // como no streamProxy.js: se der 403, tenta como o site do YouTube
      for (int modo = 0; modo < 2 && status == 403; modo++) {
        c = (HttpURLConnection) new URL(fonte.getString("url")).openConnection();
        for (Iterator<String> k = h.keys(); k.hasNext();) {
          String n = k.next();
          if (!n.equalsIgnoreCase("Accept-Encoding")) c.setRequestProperty(n, h.getString(n));
        }
        if (modo == 1) c.setRequestProperty("Origin", "https://www.youtube.com");
        c.setRequestProperty("Range", "bytes=" + ini + "-" + (ini + 10485759));
        status = c.getResponseCode();
      }
      StringBuilder r = new StringBuilder("HTTP/1.1 " + status + " OK\r\nAccess-Control-Allow-Origin: *\r\nAccept-Ranges: bytes\r\nConnection: close\r\n");
      for (String n : new String[] { "Content-Type", "Content-Length", "Content-Range" })
        if (c.getHeaderField(n) != null) r.append(n).append(": ").append(c.getHeaderField(n)).append("\r\n");
      OutputStream o = s.getOutputStream();
      o.write(r.append("\r\n").toString().getBytes());
      try (InputStream body = c.getInputStream()) {
        byte[] b = new byte[65536];
        for (int n; (n = body.read(b)) > 0;) o.write(b, 0, n);
      }
    } catch (Exception e) { /* o player cancelou ou o link expirou */ }
  }
}