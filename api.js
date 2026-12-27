// Substitui o preload/main do Electron no Android
import { registerPlugin } from '@capacitor/core';
const Yt = registerPlugin('Yt');

// padrões do celular: música em M4A com capa e clipe em 720p
if (!localStorage.getItem('formato')) localStorage.setItem('formato', JSON.stringify({ container: 'm4a', audio: 'aac' }));
if (!localStorage.getItem('qualidade')) localStorage.setItem('qualidade', 'media');

// guarda resultados por 1h para não chamar o yt-dlp de novo
const cache = new Map();
const lembrar = (chave, tarefa) => {
  const c = cache.get(chave);
  if (c && Date.now() - c.quando < 3600000) return c.valor;
  const valor = tarefa();
  cache.set(chave, { valor, quando: Date.now() });
  valor.catch(() => cache.delete(chave));
  return valor;
};
let lista = [];

// o WebView do Android não tem Media Session
if (!navigator.mediaSession) {
  Object.defineProperty(navigator, 'mediaSession', { value: { setActionHandler() {}, setPositionState() {} } });
  window.MediaMetadata = class {};
}

const musica = (id, title, artist, duration) => ({
  videoId: id, title, artist, duration,
  thumbnail: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
  thumbnail_mini: `https://i.ytimg.com/vi/${id}/mqdefault.jpg`,
  url: `https://music.youtube.com/watch?v=${id}`,
});
const achar = (o, chave, saida = []) => {
  if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) k === chave ? saida.push(v) : achar(v, chave, saida);
  return saida;
};
// atualiza o yt-dlp uma vez por dia, como no desktop
let atualizado = Promise.resolve();
if (Date.now() - Number(localStorage.getItem('ytdlpEm') || 0) > 86400000) {
  atualizado = Yt.atualizar().then(() => localStorage.setItem('ytdlpEm', Date.now())).catch(() => {});
}
const EXTRAS = ['--force-ipv4', '--remote-components', 'ejs:github'];
// erro do YouTube: limpa o cache, atualiza e tenta mais uma vez
async function comYtDlp(tarefa) {
  await atualizado;
  try {
    return await tarefa();
  } catch (e) {
    if (!/403|forbidden|signature|nsig|challenge|requested format/i.test(e.message)) throw e;
    await Yt.limparCache();
    await Yt.atualizar().catch(() => {});
    return tarefa();
  }
}
const info = (url, args = []) => comYtDlp(async () =>
  JSON.parse((await Yt.run({ url, args: ['-J', '--no-playlist', ...EXTRAS, ...args] })).out));

async function pesquisar(termo) {
  const id = /(?:v=|youtu\.be\/|shorts\/)([\w-]{11})/.exec(termo)?.[1];
  if (id) {
    const i = await info(`https://music.youtube.com/watch?v=${id}`);
    return [{ ...musica(id, i.title, i.artists?.join(', ') || i.uploader, i.duration), porId: true }];
  }
  const r = await fetch('https://music.youtube.com/youtubei/v1/search?prettyPrint=false', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://music.youtube.com' },
    body: JSON.stringify({
      context: { client: { clientName: 'WEB_REMIX', clientVersion: '1.20250101.01.00', hl: 'pt', gl: 'BR' } },
      query: termo, params: 'EgWKAQIIAWoMEA4QChADEAQQCRAF', // aba Músicas
    }),
  });
  return achar(await r.json(), 'musicResponsiveListItemRenderer').flatMap((item) => {
    const videoId = item.playlistItemData?.videoId;
    const [titulo, meta = []] = achar(item.flexColumns, 'runs');
    if (!videoId || !titulo) return [];
    const tempo = meta.at(-1)?.text.split(':').reduce((t, n) => t * 60 + Number(n), 0);
    const capa = achar(item.thumbnail, 'thumbnails')[0]?.at(-1)?.url.replace(/=w\d+-h\d+.*$/, '=w1200-h1200-l90-rj');
    const m = musica(videoId, titulo[0].text, meta[0]?.text || '', tempo || null);
    return [capa ? { ...m, capa, thumbnail: capa, thumbnail_mini: capa.replace('w1200-h1200', 'w226-h226') } : m];
  });
}

const limpar = (t) => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

async function procurarClipe(titulo, artistas) {
  const artista = artistas.split(/,|&| feat\. | ft\. /i)[0].trim();
  const r = await fetch(`https://solr.sscdn.co/youtube/v3/search?part=snippet&type=video&maxResults=8&q=${encodeURIComponent(`${titulo} ${artista}`)}`);
  const { items = [] } = await r.json();
  const videos = await Promise.all(items.map(async ({ id }) => {
    const url = `https://www.youtube.com/watch?v=${id.videoId}`;
    const o = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(url)}`);
    if (!o.ok) return null;
    const d = await o.json();
    const palavras = limpar(titulo).split(' ');
    const nota = palavras.filter((p) => limpar(d.title).includes(p)).length / palavras.length;
    return nota >= 0.65 && { url, nota: nota + (limpar(d.author_name) === limpar(artista) ? 1 : 0) };
  }));
  return videos.filter(Boolean).sort((a, b) => b.nota - a.nota);
}

async function extrair(url, q) {
  const h = { media: 720, baixa: 360, sem: 360 }[q];
  const lim = h ? `[height<=${h}]` : '';
  const i = await info(url, ['-f', `bv*[ext=mp4]${lim}+ba[ext=m4a]/bv*${lim}+ba/b`]);
  const fs = i.requested_formats || [i];
  const proxy = async (f) => f && (await Yt.proxy({ url: f.url, headers: f.http_headers || {} })).url;
  return {
    url_video: await proxy(fs.find((f) => f.vcodec !== 'none')),
    url_audio: await proxy(fs.find((f) => f.acodec !== 'none')),
  };
}

const buscarMusicas = async (termo) => (lista = await pesquisar(termo));
const buscarVideoMusica = (t, a) => lembrar(`clipe|${t}|${a}`, () => procurarClipe(t, a));
// limita as recuperações: sem isso o player tenta para sempre
const pedidos = new Map();
function avisar(texto) {
  const d = document.createElement('div');
  d.textContent = texto;
  d.style.cssText = 'position:fixed;top:40px;left:12px;right:12px;z-index:99;padding:12px;background:#000e;color:#fff;border-radius:8px;font-size:13px';
  document.body.append(d);
  setTimeout(() => d.remove(), 15000);
}
async function StreamVideo(url, q) {
  const chave = `${q}|${url}`;
  const p = pedidos.get(chave);
  const vezes = p && Date.now() - p.quando < 60000 ? p.vezes + 1 : 1;
  pedidos.set(chave, { vezes, quando: p && vezes > 1 ? p.quando : Date.now() });
  if (vezes > 1) await Yt.limparCache().catch(() => {});
  const res = await extrair(url, q);
  if (vezes > 1) {
    // mostra o motivo da falha para diagnosticar
    const r = await fetch(res.url_audio, { headers: { Range: 'bytes=0-1' } }).catch((e) => ({ status: e.message }));
    avisar(`Falha no player (tentativa ${vezes - 1}). Resposta do áudio: ${r.status}`);
  }
  if (vezes > 3) throw new Error('A mídia não toca neste aparelho');
  return res;
}

let progresso = () => {};
Yt.addListener('progresso', ({ p }) => {
  if (p <= 0) return;
  progresso.parou?.();
  progresso(`Baixando ${Math.round(p)}%`);
});

async function BaixarClipe(m, { container, video }) {
  // mostra o tempo correndo até o primeiro percentual chegar
  let s = 0;
  const relogio = setInterval(() => progresso(`Preparando… ${++s}s`), 1000);
  progresso.parou = () => clearInterval(relogio);
  try {
  let url = m.url;
  if (video) url = (await buscarVideoMusica(m.title, m.artist))[0]?.url || url;
  const args = video
    ? ['-f', 'bv*+ba/b', '-S', `res:${localStorage.getItem('dlVideo') || '2160'},vcodec:${video}`, '--merge-output-format', container]
    : ['-x', '--audio-format', container, '--audio-quality', localStorage.getItem('dlAudio') || '0'];
  // capa: converte para PNG, recorta o quadrado central e embute
  if (container !== 'webm') args.push('--embed-thumbnail', '--convert-thumbnails', 'png',
    '--ppa', `ThumbnailsConvertor+ffmpeg_o:-vf crop="'min(iw,ih)':'min(iw,ih)'"`);
  const capa = m.capa || (await pesquisar(`${m.title} ${m.artist}`).catch(() => [])).find((x) => x.capa)?.capa;
  await comYtDlp(async () => {
    let dados;
    if (capa && container !== 'webm') {
      const i = await info(url);
      dados = JSON.stringify({ ...i, title: m.title, artist: m.artist, artists: [m.artist], thumbnail: capa, thumbnails: [{ id: 'capa', url: capa }] });
    }
    await Yt.download({ url, dados, pasta: localStorage.getItem('pasta'), args: [...args, ...EXTRAS, '--embed-metadata'], nome: `${m.artist} - ${m.title}` });
  });
  return { cancelado: false };
  } finally { clearInterval(relogio); }
}

const versao = async () => ({ ...(await Yt.versao()), origem: 'app', cache: 0 });
window.YTapi = {
  buscarMusicas, buscarVideoMusica, StreamVideo, BaixarClipe,
  escolherPasta: () => Yt.escolherPasta(),
  EntrarYoutube() {}, atualizarPresenca() {},
  infoYtDlp: versao,
  atualizarYtDlp: async () => { await Yt.atualizar(); return versao(); },
  limparCache: async () => { await Yt.limparCache(); return versao(); },
  aoStatusYtDlp: () => () => {},
  aoProgredirDownload: (cb) => { progresso = cb; return () => { progresso = () => {}; }; },
};