// Substitui o preload/main do Electron no Android
import { registerPlugin } from '@capacitor/core';
const Yt = registerPlugin('Yt');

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

async function buscarMusicas(termo) {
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

async function buscarVideoMusica(titulo, artistas) {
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

async function StreamVideo(url, q) {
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

let progresso = () => {};
Yt.addListener('progresso', ({ p }) => progresso(`Baixando ${Math.max(0, Math.round(p))}%`));

async function BaixarClipe(m, { container, video }) {
  let url = m.url;
  if (video) url = (await buscarVideoMusica(m.title, m.artist))[0]?.url || url;
  const args = video
    ? ['-f', 'bv*+ba/b', '-S', `vcodec:${video}`, '--merge-output-format', container]
    : ['-x', '--audio-format', container, '--audio-quality', '0'];
  if (!['webm', 'opus'].includes(container)) args.push('--embed-thumbnail');
  await Yt.download({ url, args: [...args, '--embed-metadata'], nome: `${m.artist} - ${m.title}` });
  return { cancelado: false };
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
