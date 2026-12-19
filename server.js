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
  for (const [id, j] of jogadores) if (agora - j.visto > 15000) jogadores.delete(id);
  while (conversas.length && agora - conversas[0].quando > 120000) conversas.shift();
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
    for (const linha of corpo.split('\n')) {
      const i = linha.indexOf('=');
      if (i > 0) campo[linha.slice(0, i).trim()] = linha.slice(i + 1).trim();
    }
    if (CODIGO && campo.codigo !== CODIGO) { responder(res, ['ok=0', 'erro=codigo']); return; }
    limpar();
    let id = campo.id || '';
    if (!jogadores.has(id)) {
      id = crypto.randomUUID();
      jogadores.set(id, {nome: 'Jogador', x: 300, y: 300, z: 0, passo: 0, superficie: 3, visto: Date.now()});
    }
    const j = jogadores.get(id);
    j.nome = (campo.nome || j.nome).slice(0, 30).replace(/[|\n\r]/g, ' ');
    j.x = Math.max(1, Math.min(500, parseInt(campo.x) || j.x));
    j.y = Math.max(1, Math.min(500, parseInt(campo.y) || j.y));
    j.z = Math.max(0, Math.min(100, parseInt(campo.z) || 0));
    j.passo = parseInt(campo.passo) || 0;
    j.superficie = parseInt(campo.superficie) || 3;
    j.visto = Date.now();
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
    for (const c of conversas) {
      if (c.id !== id && c.quando > desde)
        linhas.push('conversa=' + [c.quando, c.nome, c.texto].join('|'));
    }
    responder(res, linhas);
  });
});
servidor.listen(PORT, () => console.log('Belora online na porta ' + PORT));
