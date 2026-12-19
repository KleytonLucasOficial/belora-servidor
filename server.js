// Servidor particular do Belora: presenca, posicao, passos,
// conversa por texto, horario e clima iguais para todos.
// Sem dependencias: roda com "node server.js" em qualquer
// hospedagem gratuita de Node (Render, Railway, Fly etc.).
// Codigo do mundo: variavel de ambiente BELORA_CODIGO.
// Sem ela, aceita o codigo que vier no servidor.txt do jogo,
// mas o certo e definir a variavel na hospedagem.
const http = require('http');
const crypto = require('crypto');
const PORT = process.env.PORT || 3000;
const CODIGO = process.env.BELORA_CODIGO || '';
// Epoca fixa do mundo: 2026-12-19 as 0 horas no horario de
// Brasilia (UTC-3) foi Heliórym, dia 1 de Álvorim do ano 500,
// 0 horas no jogo. O relogio do mundo e calculado a partir
// desta data fixa, correndo 3x o tempo real — nunca a partir
// de quando o servidor acordou. Assim, o plano gratuito
// dormir, reiniciar ou redeployar nunca volta o horario a
// zero: ele continua passando mesmo com todos fora.
const EPOCA_MUNDO_MS = Date.UTC(2026, 11, 19, 3, 0, 0);
function mundoSegundosAgora() {
  return Math.max(0, Math.floor((Date.now() - EPOCA_MUNDO_MS) / 1000 * 3));
}
const jogadores = new Map(); // id -> dados
const conversas = []; // {id, nome, texto, quando}
// Fila de eventos de passo com horario: cada passo de cada
// jogador vira um evento numerado, para o outro cliente tocar
// os passos na cadencia real, sem perder nem juntar tudo.
const eventosPasso = []; // {seq, id, x, y, z, superficie, quando}
// Comeca no relogio atual: se o servidor reiniciar, os numeros
// novos continuam maiores que os de antes da queda, e nenhum
// passo se perde na reconexao.
let seqEvento = Date.now();
function climaAgora() {
  // Periodos de 4 minutos reais contados da epoca fixa do
  // mundo, deterministicos: todos veem o mesmo clima, ele
  // muda sozinho com o tempo e nao reinicia quando o
  // servidor dorme e acorda.
  const periodo = Math.floor((Date.now() - EPOCA_MUNDO_MS) / 240000);
  const h = crypto.createHash('sha256').update('belora-clima-' + periodo).digest()[0] % 100;
  if (h < 42) return 0; if (h < 58) return 1; if (h < 78) return 2;
  if (h < 91) return 3; return 4;
}
function limpar() {
  const agora = Date.now();
  for (const [id, j] of jogadores) if (agora - j.visto > 60000) jogadores.delete(id);
  while (conversas.length && agora - conversas[0].quando > 120000) conversas.shift();
  while (eventosPasso.length && agora - eventosPasso[0].quando > 30000) eventosPasso.shift();
}
function responder(res, linhas) {
  res.writeHead(200, {'Content-Type': 'text/plain; charset=utf-8'});
  res.end(linhas.join('\n') + '\n');
}
const servidor = http.createServer((req, res) => {
  if (req.method === 'GET') {
    responder(res, ['ok=1', 'servico=Belora online',
      'mundoSegundos=' + mundoSegundosAgora(), 'clima=' + climaAgora()]);
    return;
  }
  let corpo = '';
  req.on('data', d => { corpo += d; if (corpo.length > 8192) req.destroy(); });
  req.on('end', () => {
    const campo = {};
    const eventosRecebidos = [];
    for (const linha of corpo.split('\n')) {
      const i = linha.indexOf('=');
      if (i > 0) {
        const chave = linha.slice(0, i).trim();
        const valor = linha.slice(i + 1).trim();
        if (chave === 'evento') eventosRecebidos.push(valor);
        else campo[chave] = valor;
      }
    }
    if (CODIGO && campo.codigo !== CODIGO) { responder(res, ['ok=0', 'erro=codigo']); return; }
    limpar();
    let id = campo.id || '';
    if (!jogadores.has(id)) {
      // Servidor reiniciou (plano gratuito dormindo): reaproveita
      // o id que o cliente ja tinha, para a presenca nao trocar
      // de identidade nem anunciar saida/entrada a toa.
      if (!/^[A-Za-z0-9-]{8,64}$/.test(id)) id = crypto.randomUUID();
      jogadores.set(id, {nome: 'Jogador', x: 300, y: 300, z: 0, passo: 0, superficie: 3, visto: Date.now(), ultimoEvento: 0});
    }
    const j = jogadores.get(id);
    j.nome = (campo.nome || j.nome).slice(0, 30).replace(/[|\n\r]/g, ' ');
    j.x = Math.max(1, Math.min(500, parseInt(campo.x) || j.x));
    j.y = Math.max(1, Math.min(500, parseInt(campo.y) || j.y));
    j.z = Math.max(0, Math.min(100, parseInt(campo.z) || 0));
    j.passo = parseInt(campo.passo) || 0;
    j.superficie = parseInt(campo.superficie) || 3;
    j.visto = Date.now();
    for (const ev of eventosRecebidos) {
      const partes = ev.split(',').map(v => parseInt(v) || 0);
      const seqJogador = partes[0];
      if (seqJogador <= (j.ultimoEvento || 0)) continue;
      j.ultimoEvento = seqJogador;
      eventosPasso.push({seq: ++seqEvento, id,
        x: Math.max(1, Math.min(500, partes[1] || j.x)),
        y: Math.max(1, Math.min(500, partes[2] || j.y)),
        z: Math.max(0, Math.min(100, partes[3] || 0)),
        superficie: partes[4] || 3, quando: Date.now()});
    }
    if (campo.conversa) {
      conversas.push({id, nome: j.nome, texto: campo.conversa.slice(0, 200).replace(/[|\n\r]/g, ' '), quando: Date.now()});
    }
    const desde = parseInt(campo.desdeConversa) || 0;
    const linhas = ['ok=1', 'id=' + id,
      'mundoSegundos=' + mundoSegundosAgora(),
      'clima=' + climaAgora()];
    for (const [outroId, o] of jogadores) {
      if (outroId === id) continue;
      linhas.push('jogador=' + [outroId, o.nome, o.x, o.y, o.z, o.passo, o.superficie].join('|'));
    }
    const desdeEvento = parseInt(campo.desdeEvento) || 0;
    for (const e of eventosPasso) {
      if (e.id !== id && e.seq > desdeEvento)
        linhas.push('eventoPasso=' + [e.seq, e.id, e.x, e.y, e.z, e.superficie, e.quando].join('|'));
    }
    for (const c of conversas) {
      if (c.id !== id && c.quando > desde)
        linhas.push('conversa=' + [c.quando, c.nome, c.texto].join('|'));
    }
    responder(res, linhas);
  });
});
servidor.listen(PORT, () => console.log('Belora online na porta ' + PORT));
