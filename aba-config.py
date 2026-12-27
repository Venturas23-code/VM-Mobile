# Rode dentro da pasta VM-Mobile: python3 aba-config.py
import os, sys
if os.path.exists('config.jsx'): sys.exit('A aba já foi aplicada.')
arquivos = {f: open(f).read() for f in ['api.js', 'main.jsx', 'mobile.css', 'java/YtPlugin.java']}
def edit(f, a, b):
    if a not in arquivos[f]: sys.exit(f'Trecho não encontrado em {f}: {a}')
    arquivos[f] = arquivos[f].replace(a, b, 1)

edit('api.js', "'--audio-quality', '0'", "'--audio-quality', localStorage.getItem('dlAudio') || '0'")
edit('api.js', "`vcodec:${video}`", "`res:${localStorage.getItem('dlVideo') || '2160'},vcodec:${video}`")
edit('api.js', "await Yt.download({ url, dados,", "await Yt.download({ url, dados, pasta: localStorage.getItem('pasta'),")
edit('api.js', "  EntrarYoutube() {},", "  escolherPasta: () => Yt.escolherPasta(),\n  EntrarYoutube() {},")

edit('main.jsx', "import './mobile.css';", "import './mobile.css';\nimport Config from './config.jsx';")
edit('main.jsx', "render(<App />)", "render(<><App /><Config /></>)")

arquivos['mobile.css'] += '''
/* configurações */
.Topo .Manutencao { display: none; }
.Topo h1 { padding-right: 3rem; }
.Engrenagem { position: fixed; top: calc(.75rem + env(safe-area-inset-top)); right: .75rem; z-index: 20; width: 44px; height: 44px; border: 0; border-radius: 50%; background: var(--superficie); font-size: 1.3rem; }
.Config { position: fixed; inset: 0; z-index: 60; overflow-y: auto; background: var(--fundo); padding: calc(1rem + env(safe-area-inset-top)) 1rem 2rem; }
.Config label { display: grid; gap: .4rem; margin-bottom: 1.25rem; }
.Config select, .Config > button { min-height: 48px; border-radius: 12px; background: var(--superficie); color: var(--texto); border: 0; padding: 0 1rem; font: inherit; }
.Config > button { width: 100%; margin-bottom: 1.25rem; }
.Config .Manutencao { display: flex; }
'''

java = 'java/YtPlugin.java'
edit(java, "import android.content.ContentValues;", """import android.app.Activity;
import android.content.ContentValues;
import android.content.Intent;
import android.provider.DocumentsContract;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.annotation.ActivityCallback;""")
edit(java, "        Uri uri = getContext().getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);", """        Uri uri;
        String destino = call.getString("pasta");
        if (destino == null) uri = getContext().getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
        else {
          Uri arvore = Uri.parse(destino);
          Uri dir = DocumentsContract.buildDocumentUriUsingTree(arvore, DocumentsContract.getTreeDocumentId(arvore));
          uri = DocumentsContract.createDocument(getContext().getContentResolver(), dir, "application/octet-stream", f.getName());
        }""")
edit(java, "  @PluginMethod public void versao(", """  @PluginMethod public void escolherPasta(PluginCall call) {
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

  @PluginMethod public void versao(""")

for f, t in arquivos.items(): open(f, 'w').write(t)
open('config.jsx', 'w').write('''import { useState } from 'react';
import Manutencao from '../src/Manutencao.jsx';

function Opcao({ nome, chave, itens }) {
  const [valor, setValor] = useState(localStorage.getItem(chave) || itens[0][0]);
  return (
    <label>{nome}
      <select value={valor} onChange={(e) => { setValor(e.target.value); localStorage.setItem(chave, e.target.value); }}>
        {itens.map(([v, texto]) => <option key={v} value={v}>{texto}</option>)}
      </select>
    </label>
  );
}

export default function Config() {
  const [aberto, setAberto] = useState(false);
  const [pasta, setPasta] = useState(localStorage.getItem('pastaNome') || 'Downloads');
  const escolher = async () => {
    try {
      const { uri, nome } = await window.YTapi.escolherPasta();
      localStorage.setItem('pasta', uri);
      localStorage.setItem('pastaNome', nome);
      setPasta(nome);
    } catch { /* cancelado */ }
  };
  const padrao = () => {
    localStorage.removeItem('pasta');
    localStorage.removeItem('pastaNome');
    setPasta('Downloads');
  };
  if (!aberto) return <button className="Engrenagem" aria-label="Configurações" onClick={() => setAberto(true)}>⚙</button>;
  return (
    <div className="Config">
      <button onClick={() => setAberto(false)}>← Voltar</button>
      <h2>Configurações</h2>
      <Opcao nome="Qualidade do vídeo baixado" chave="dlVideo" itens={[['2160', 'Máxima (até 4K)'], ['1080', '1080p'], ['720', '720p'], ['480', '480p']]} />
      <Opcao nome="Qualidade do áudio convertido" chave="dlAudio" itens={[['0', 'Melhor'], ['192K', '192 kbps'], ['128K', '128 kbps']]} />
      <p>Salvar em: {pasta}</p>
      <button onClick={escolher}>Escolher pasta</button>
      <button onClick={padrao}>Usar Downloads</button>
      <Manutencao />
    </div>
  );
}
''')
print('Aba de configurações aplicada.')