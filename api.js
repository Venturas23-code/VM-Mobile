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
const info = async (url, args = []) => JSON.parse((await Yt.run({ url, args: ['-J', '--no-playlist', ...args] })).out);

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
    return [musica(videoId, titulo[0].text, meta[0]?.text || '', tempo || null)];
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
const fluxo = (url, q) => lembrar(`${q}|${url}`, () => extrair(url, q));

// enquanto uma música abre, já prepara a próxima da lista
async function preparar(m) {
  if (!m) return;
  const q = localStorage.getItem('qualidade');
  const url = q === 'sem' ? m.url : (await buscarVideoMusica(m.title, m.artist))[0]?.url;
  if (url) await fluxo(url, q);
}
let atual = '';
async function StreamVideo(url, q) {
  // pedir a mesma faixa de novo significa que o link falhou
  if (atual === url) cache.delete(`${q}|${url}`);
  atual = url;
  const res = await fluxo(url, q);
  const clipes = await Promise.all(lista.map((m) => cache.get(`clipe|${m.title}|${m.artist}`)?.valor?.catch(() => [])));
  const pos = lista.findIndex((m, n) => m.url === url || clipes[n]?.[0]?.url === url);
  if (pos >= 0) preparar(lista[pos + 1]).catch(() => {});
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
    ? ['-f', 'bv*+ba/b', '-S', `vcodec:${video}`, '--merge-output-format', container]
    : ['-x', '--audio-format', container, '--audio-quality', '0'];
  // capa: converte para PNG, recorta o quadrado central e embute
  if (container !== 'webm') args.push('--embed-thumbnail', '--convert-thumbnails', 'png',
    '--ppa', `ThumbnailsConvertor+ffmpeg_o:-vf crop="'min(iw,ih)':'min(iw,ih)'"`);
  await Yt.download({ url, args: [...args, '--embed-metadata'], nome: `${m.artist} - ${m.title}` });
  return { cancelado: false };
  } finally { clearInterval(relogio); }
}

const versao = async () => ({ ...(await Yt.versao()), origem: 'app', cache: 0 });
window.YTapi = {
  buscarMusicas, buscarVideoMusica, StreamVideo, BaixarClipe,
  EntrarYoutube() {}, atualizarPresenca() {},
  infoYtDlp: versao,
  atualizarYtDlp: async () => { await Yt.atualizar(); return versao(); },
  limparCache: async () => { await Yt.limparCache(); return versao(); },
  aoStatusYtDlp: () => () => {},
  aoProgredirDownload: (cb) => { progresso = cb; return () => { progresso = () => {}; }; },
};
