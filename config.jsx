import { useState } from 'react';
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
