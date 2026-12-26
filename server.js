// Servidor particular do Belora: presenca, posicao, passos,
// conversa por texto, horario e clima iguais para todos.
// Sem dependencias: roda com "node server.js" em qualquer
// hospedagem gratuita de Node (Render, Railway, Fly etc.).
//
// Protecao (2026-12-19): o codigo do mundo vem SOMENTE da
// variavel de ambiente BELORA_CODIGO. Sem ela o servidor
// recusa entrar (fecha a porta em vez de abrir para todos).
// Limites de requisicoes, chat, passos e clientes, validacao
// de coordenadas/nome/mensagem, anti-teleporte, nome ativo
// sem duplicar e sessao que nao vaza para os outros
// jogadores. Limite honesto: quem tem o pacote do jogo tem
// o codigo do mundo no servidor.txt; a protecao forte de
// verdade vem com contas/criacao de personagem no futuro.
const http = require('http');
const crypto = require('crypto');
const PORT = process.env.PORT || 3000;
const CODIGO = process.env.BELORA_CODIGO || '';
if (!CODIGO) console.log('AVISO: BELORA_CODIGO nao definido; entradas recusadas.');
else if (CODIGO.length < 12) console.log('AVISO: BELORA_CODIGO curto; use um codigo longo.');

// Epoca fixa do mundo: 2026-12-19 as 0 horas no horario de
// Brasilia (UTC-3) foi Heliórym, dia 1 de Álvorim do ano 500,
// 0 horas no jogo. O relogio corre 3x o tempo real a partir
// desta data fixa, nunca de quando o servidor acordou.
const EPOCA_MUNDO_MS = Date.UTC(2026, 11, 19, 3, 0, 0);
function mundoSegundosAgora() {
  return Math.max(0, Math.floor((Date.now() - EPOCA_MUNDO_MS) / 1000 * 3));
}
// NPC pacifico, vendedor de algodao doce (pedido de
// Kleyton em 2026-12-20): anda aleatorio pela zona da
// praca toda (x/y 261/340), sem direcao fixa: sorteia um
// destino de cada vez - as vezes qualquer parte da praca,
// as vezes perto da borda, as vezes em volta da fonte - e
// caminha ate la a 1 passo por segundo, sem atravessar
// paredes nem colunas e sem entrar na fonte (paredes
// externas x/y 288/313). A matraca dele bate de 15 em 15
// segundos pelo relogio da epoca fixa do mundo. O
// servidor guarda o estado dele e manda posicao e
// relogio (npc/npcMs) em toda resposta: os dois clientes
// veem o mesmo vendedor no mesmo lugar, com passos e
// matraca posicionais acompanhando ele. Servidor dormindo
// nao simula o tempo parado: ao acordar ele retoma de
// onde estava. Nao briga e ainda nao vende nada.
const jogadores = new Map(); // id interno (segredo da sessao) -> dados
const NPC_PASSO_MS = 1000; // 1 passo por segundo
const NPC_MATRACA_INTERVALO_MS = 15000;
const NPC_PRACA = {xMin: 261, xMax: 340, yMin: 261, yMax: 340};
const NPC_FONTE = {xMin: 288, xMax: 313, yMin: 288, yMax: 313};
function npcCelulaLivre(x, y) {
  // O vendedor e solido no espaco dele (pedido de Kleyton,
  // 2026-12-20) e nunca anda para o espaco de um jogador:
  // sem atravessar, sem bugar junto, sincronizado para os
  // dois esbarrarem nele no mesmo lugar.
  // NPCs futuros tambem nao atravessam barreira nenhuma
  // (pedido de Kleyton em 2026-12-21): base do templo
  // preenchendo ate o chao, paredes, portal, escadaria,
  // corredor, corrimao, restaurante, porta e colunas
  // barram o passo do NPC.
  if (x < NPC_PRACA.xMin || x > NPC_PRACA.xMax
    || y < NPC_PRACA.yMin || y > NPC_PRACA.yMax) return false;
  if (x >= NPC_FONTE.xMin && x <= NPC_FONTE.xMax
    && y >= NPC_FONTE.yMin && y <= NPC_FONTE.yMax) return false;
  if (x >= 272 && x <= 328 && y >= 411 && y <= 500) return false; // .185: templo estendido ate o limite, altar ao norte
  if (x >= 298 && x <= 302 && y >= 371 && y <= 410) return false;
  if ((x === 297 || x === 303) && y >= 371 && y <= 410) return false;
  if ((x === 1 || x === 32) && y >= 469 && y <= 500) return false;
  if ((y === 469 || y === 500) && x >= 1 && x <= 32) return false;
  // Barraquinhas da praca: colunas e NPCs parados no
  // centro barram o passo do algodao-doce. Alinhamento
  // .148: sorveteiro e flores um passinho pra norte,
  // doces um passinho pra leste, frutas intacta.
  if ([[250,341],[260,341],[260,351],[250,351],
       [341,250],[341,260],[351,250],[351,260],
       [341,341],[341,351],[351,341],[351,351],
       [250,250],[250,260],[260,250],[260,260],
       [255,346],[346,255],[346,346],[255,255]]
      .some(([cx, cy]) => cx === x && cy === y))
    return false;
  for (const j of jogadores.values())
    if (j.posicaoAceita && j.x === x && j.y === y) return false;
  return true;
}
function npcInteiroEntre(min, max) {
  return min + Math.floor(Math.random() * (max - min + 1));
}
function npcNovoDestino(npc) {
  // Destino sorteado: praca toda, borda ou volta da
  // fonte, para ele aparecer em toda parte sem rumo fixo.
  for (let tentativa = 0; tentativa < 40; tentativa++) {
    const sorteio = Math.random();
    let x, y;
    if (sorteio < 0.30) {
      // Perto da borda da praca.
      const lado = npcInteiroEntre(0, 3);
      const margem = npcInteiroEntre(0, 3);
      if (lado === 0) { x = NPC_PRACA.xMin + margem; y = npcInteiroEntre(NPC_PRACA.yMin, NPC_PRACA.yMax); }
      else if (lado === 1) { x = NPC_PRACA.xMax - margem; y = npcInteiroEntre(NPC_PRACA.yMin, NPC_PRACA.yMax); }
      else if (lado === 2) { y = NPC_PRACA.yMin + margem; x = npcInteiroEntre(NPC_PRACA.xMin, NPC_PRACA.xMax); }
      else { y = NPC_PRACA.yMax - margem; x = npcInteiroEntre(NPC_PRACA.xMin, NPC_PRACA.xMax); }
    } else if (sorteio < 0.60) {
      // Em volta da fonte, a poucos passos dela.
      const lado = npcInteiroEntre(0, 3);
      const afastamento = npcInteiroEntre(1, 6);
      if (lado === 0) { x = NPC_FONTE.xMin - afastamento; y = npcInteiroEntre(NPC_FONTE.yMin - 4, NPC_FONTE.yMax + 4); }
      else if (lado === 1) { x = NPC_FONTE.xMax + afastamento; y = npcInteiroEntre(NPC_FONTE.yMin - 4, NPC_FONTE.yMax + 4); }
      else if (lado === 2) { y = NPC_FONTE.yMin - afastamento; x = npcInteiroEntre(NPC_FONTE.xMin - 4, NPC_FONTE.xMax + 4); }
      else { y = NPC_FONTE.yMax + afastamento; x = npcInteiroEntre(NPC_FONTE.xMin - 4, NPC_FONTE.xMax + 4); }
    } else {
      x = npcInteiroEntre(NPC_PRACA.xMin, NPC_PRACA.xMax);
      y = npcInteiroEntre(NPC_PRACA.yMin, NPC_PRACA.yMax);
    }
    if (npcCelulaLivre(x, y)
        && Math.abs(x - npc.x) + Math.abs(y - npc.y) >= 8) {
      npc.tx = x; npc.ty = y; return;
    }
  }
  npc.tx = npc.x; npc.ty = npc.y;
}
function npcUmPasso(npc) {
  if (npc.x === npc.tx && npc.y === npc.ty) {
    npcNovoDestino(npc); npc.passosDestino = 0;
  }
  if (++npc.passosDestino > 400) {
    // Seguranca: destino demorando demais, sorteia outro.
    npcNovoDestino(npc); npc.passosDestino = 0;
    npc.desvioEixo = 0;
  }
  // Desviando da fonte: anda de lado ao longo da parede
  // dela ate passar do canto, depois retoma o rumo.
  if (npc.desvioEixo) {
    const desvioX = npc.desvioEixo === 1 ? npc.x + npc.desvioSinal : npc.x;
    const desvioY = npc.desvioEixo === 2 ? npc.y + npc.desvioSinal : npc.y;
    if (!npcCelulaLivre(desvioX, desvioY)) {
      // Jogador no caminho do desvio: espera/sorteia outro
      // destino em vez de entrar no espaco dele.
      npc.desvioEixo = 0; npcNovoDestino(npc); return;
    }
    npc.x = desvioX; npc.y = desvioY;
    npc.passo++;
    const coord = npc.desvioEixo === 1 ? npc.x : npc.y;
    if (coord === npc.desvioAte) npc.desvioEixo = 0;
    return;
  }
  const dx = npc.tx - npc.x, dy = npc.ty - npc.y;
  // Anda para o destino sem direcao fixa: o eixo que falta
  // mais costuma ir primeiro, mas as vezes o outro, para o
  // caminho nao ser sempre o mesmo desenho.
  let ordem;
  if (dx !== 0 && dy !== 0)
    ordem = (Math.abs(dx) >= Math.abs(dy)) === (Math.random() < 0.75)
      ? [[Math.sign(dx), 0], [0, Math.sign(dy)]]
      : [[0, Math.sign(dy)], [Math.sign(dx), 0]];
  else if (dx !== 0) ordem = [[Math.sign(dx), 0]];
  else ordem = [[0, Math.sign(dy)]];
  for (const [mx, my] of ordem) {
    if (npcCelulaLivre(npc.x + mx, npc.y + my)) {
      npc.x += mx; npc.y += my; npc.passo++;
      return;
    }
  }
  // Rumo barrado pela fonte: contorna pelo canto mais
  // perto, andando de lado ate sair da faixa dela.
  const [mx, my] = ordem[0];
  if (my !== 0) {
    npc.desvioEixo = 1;
    npc.desvioSinal = npc.x - 287 <= 314 - npc.x ? -1 : 1;
    npc.desvioAte = npc.desvioSinal < 0 ? 287 : 314;
  } else {
    npc.desvioEixo = 2;
    npc.desvioSinal = npc.y - 287 <= 314 - npc.y ? -1 : 1;
    npc.desvioAte = npc.desvioSinal < 0 ? 287 : 314;
  }
  npcUmPasso(npc);
}
const npcEstado = {x: 275, y: 275, tx: 275, ty: 275,
  passo: 0, ultimoPassoEm: 0, passosDestino: 0,
  desvioEixo: 0, desvioSinal: 0, desvioAte: 0,
  alvoCompraX: null, alvoCompraY: null,
  compradorAlvoId: null};
npcNovoDestino(npcEstado);
function npcAgora(agoraMs) {
  const agora = agoraMs === undefined ? Date.now() : agoraMs;
  if (!npcEstado.ultimoPassoEm
      || agora - npcEstado.ultimoPassoEm > 10000) {
    // Servidor acordando: retoma de onde estava, sem
    // simular horas de passeio de uma vez.
    npcEstado.ultimoPassoEm = agora;
  }
  // Comprando dele (menu de produtos, 2026-12-21): ele
  // para de andar para todos enquanto alguem compra; o
  // relogio do passo acompanha para nao dar rajada depois.
  let comprador = null;
  for (const j of jogadores.values()) {
    if (!j.comprandoAlgodaoAte || agora >= j.comprandoAlgodaoAte)
      continue;
    if (j.id === npcEstado.compradorAlvoId) { comprador = j; break; }
    if (!comprador) comprador = j;
  }
  if (comprador) {
    // Menu de vendedores (.127, decisao de Kleyton):
    // quando o menu abre, ele PARA onde esta, para
    // todos, e quem se aproxima e o jogador, igual aos
    // vendedores parados. Nada de vir andando ate o
    // comprador nem de seguir depois. O alvo mandado
    // ao cliente e a posicao parada dele, para o
    // cliente saber onde ele ficou. O relogio do passo
    // acompanha para nao dar rajada ao voltar a andar.
    npcEstado.alvoCompraX = npcEstado.x;
    npcEstado.alvoCompraY = npcEstado.y;
    npcEstado.compradorAlvoId = comprador.id;
    npcEstado.ultimoPassoEm = agora;
    npcEstado.tx = npcEstado.x; npcEstado.ty = npcEstado.y;
  } else {
    npcEstado.alvoCompraX = null;
    npcEstado.alvoCompraY = null;
    npcEstado.compradorAlvoId = null;
    while (agora - npcEstado.ultimoPassoEm >= NPC_PASSO_MS) {
      npcEstado.ultimoPassoEm += NPC_PASSO_MS;
      npcUmPasso(npcEstado);
    }
  }
  const ms = Math.max(0, agora - EPOCA_MUNDO_MS);
  return {ms, x: npcEstado.x, y: npcEstado.y, z: 0,
    superficie: 4, passo: npcEstado.passo,
    matracaCiclo: Math.floor(ms / NPC_MATRACA_INTERVALO_MS),
    matracaMs: ms % NPC_MATRACA_INTERVALO_MS,
    alvoAtivo: npcEstado.alvoCompraX === null ? 0 : 1,
    alvoX: npcEstado.alvoCompraX || 0,
    alvoY: npcEstado.alvoCompraY || 0};
}
function climaAgora() {
  const periodo = Math.floor((Date.now() - EPOCA_MUNDO_MS) / 240000);
  const h = crypto.createHash('sha256').update('belora-clima-' + periodo).digest()[0] % 100;
  if (h < 42) return 0; if (h < 58) return 1; if (h < 78) return 2;
  if (h < 91) return 3; return 4;
}

// --- Limites (jogo normal: consulta a cada 100 ms, correr a
// 6 passos/s; os tetos ficam bem acima disso) ---
// Canais com ate 5000 caracteres (pedido de Kleyton em
// 2026-12-20): o corpo precisa caber tres mensagens
// maximas em UTF-8 no mesmo pedido, e a resposta manda
// no maximo ~10000 caracteres por canal de cada vez (pelo
// menos uma mensagem inteira), para nao floodar quem
// recebe; o resto vai na consulta seguinte, sem se perder.
const MAX_MENSAGEM = 5000;
const MAX_CORPO = 65536;
const MAX_CARACTERES_RESPOSTA_CANAL = 10000;
const MAX_JOGADORES = 100;
const MAX_SESSOES_POR_IP = 8;
const MAX_EVENTOS_POR_PEDIDO = 40;
const MAX_CONVERSAS_GUARDADAS = 200;
const MAX_EVENTOS_GUARDADOS = 2000;
const SUPERFICIES = new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17]); // 14: piso do templo (Passo05); 15: altar; 16: carpete da cabine do elevador; 17: trilho de ferro da porta do elevador (.260)

// Presenca estavel por pessoa (2026-12-20, flood do Online):
// sessao antiga e sessao nova da mesma pessoa conviviam ate
// 60 s e as duas iam na lista, fazendo o outro anunciar a
// entrada sem parar. A presenca tem apelido proprio, estavel
// entre reconexoes, e a lista manda uma linha por pessoa,
// com os dados da sessao vista mais recentemente.
const presencas = new Map(); // nome normalizado -> {publico, visto}
const conversas = [];
const falas = [];
const gritos = [];
// Canal Telepatia (pedido de Kleyton em 2026-12-20):
// privado entre duas pessoas. A mensagem so e entregue
// ao destinatario e o resultado (entregue, ausente ou
// telepatia do destinatario desabilitada) volta so para
// quem mandou, para o som de enviado tocar so com a
// entrega confirmada. Pedido repetido (mesma pessoa e
// mesmo numero) nao entrega duas vezes.
const telepatias = []; // {seq, paraPresenca, deNome, texto, quando}
const telepatiaResultados = []; // {seq, paraPresenca, pedido, estado, nomeDestino, quando}
const telepatiaPedidosVistos = new Map(); // presenca:pedido -> quando
let seqTelepatia = Date.now();
const eventosPasso = [];
let seqEvento = Date.now();
const baldes = new Map(); // chave -> {fichas, quando} limite por ritmo
const falhasCodigo = new Map(); // ip -> {vezes, desde, bloqueadoAte}

function gastarFicha(chave, capacidade, porSegundo, custo) {
  const agora = Date.now();
  let b = baldes.get(chave);
  if (!b) { b = {fichas: capacidade, quando: agora}; baldes.set(chave, b); }
  b.fichas = Math.min(capacidade, b.fichas + (agora - b.quando) / 1000 * porSegundo);
  b.quando = agora;
  if (b.fichas < custo) return false;
  b.fichas -= custo;
  return true;
}
function gastarMensagem(canal, id, texto) {
  // Ritmo de sempre (rajada de 4, depois 1 a cada ~1,7 s)
  // mais um balde de tamanho: rajada de 10000 caracteres,
  // recarregando 1000 por segundo. Mensagem longa de
  // verdade passa; flood de texto gigante, nao.
  return gastarFicha(canal + ':' + id, 4, 0.6, 1)
    && gastarFicha(canal + '-tamanho:' + id, 10000, 1000,
      [...texto].length);
}
function limpar() {
  const agora = Date.now();
  for (const [id, j] of jogadores) if (agora - j.visto > 60000) jogadores.delete(id);
  for (const [nome, p] of presencas) if (agora - p.visto > 60000) presencas.delete(nome);
  while (conversas.length && agora - conversas[0].quando > 120000) conversas.shift();
  while (falas.length && agora - falas[0].quando > 120000) falas.shift();
  while (gritos.length && agora - gritos[0].quando > 120000) gritos.shift();
  while (telepatias.length && agora - telepatias[0].quando > 120000) telepatias.shift();
  while (telepatiaResultados.length && agora - telepatiaResultados[0].quando > 120000) telepatiaResultados.shift();
  for (const [k, quando] of telepatiaPedidosVistos)
    if (agora - quando > 120000) telepatiaPedidosVistos.delete(k);
  while (eventosPasso.length && agora - eventosPasso[0].quando > 30000) eventosPasso.shift();
  if (baldes.size > 5000) for (const [k, b] of baldes) if (agora - b.quando > 600000) baldes.delete(k);
  for (const [ip, f] of falhasCodigo)
    if (agora - f.desde > 600000 && agora > f.bloqueadoAte) falhasCodigo.delete(ip);
}
function responder(res, status, linhas) {
  if (res.writableEnded) return;
  const corpo = linhas.join('\n') + '\n';
  res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': Buffer.byteLength(corpo),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(corpo);
}
function ipDoPedido(req) {
  // Atrás do Render, o primeiro endereco do X-Forwarded-For e
  // o do visitante; sem ele, o endereco da conexao.
  const xff = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  const ip = /^[0-9a-fA-F:.]{3,45}$/.test(xff) ? xff : (req.socket.remoteAddress || 'desconhecido');
  return ip.slice(0, 45);
}
function codigoConfere(recebido) {
  if (!CODIGO || typeof recebido !== 'string' || recebido.length > 128) return false;
  const a = crypto.createHash('sha256').update(recebido).digest();
  const b = crypto.createHash('sha256').update(CODIGO).digest();
  return crypto.timingSafeEqual(a, b);
}
function textoLimpo(valor, maximo) {
  const limpo = String(valor || '')
    .replace(/[\u0000-\u001f\u007f|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  // Corta por caracteres inteiros, nunca no meio de uma
  // letra acentuada: 5000 caracteres sao 5000 letras.
  const letras = [...limpo];
  return (letras.length > maximo
    ? letras.slice(0, maximo).join('') : limpo).trim();
}
function inteiro(valor) {
  if (!/^-?\d{1,16}$/.test(String(valor || ''))) return null;
  return parseInt(valor, 10);
}
function nomeNormalizado(nome) {
  return nome.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}
function nomeDeExibicao(j) {
  // Ninguem se passa por quem ja esta no mundo: nome ativo
  // repetido ganha numero no fim (Kleyton, Kleyton (2)...).
  const base = nomeNormalizado(j.nomeBase);
  const agora = Date.now();
  const usados = new Set();
  for (const [id, o] of jogadores) {
    if (id === j.id || agora - o.visto > 20000) continue;
    if (nomeNormalizado(o.nomeBase) === base) usados.add(o.nome);
  }
  if (!usados.has(j.nomeBase)) return j.nomeBase;
  for (let n = 2; n < 100; n++) {
    const candidato = j.nomeBase + ' (' + n + ')';
    if (!usados.has(candidato)) return candidato;
  }
  return j.nomeBase + ' (' + j.publico.slice(0, 4) + ')';
}
function posicaoValida(x, y, z) {
  if (x === null || y === null || z === null) return false;
  if (x < 1 || x > 500 || y < 1 || y > 500 || z < 0 || z > 40) return false;
  // Fileira de trilho ocupando o quadrado ao lado da
  // escadaria e do corredor do templo (x=297 e x=303,
  // y=371/410): ninguem fica dentro do trilho.
  if ((x === 297 || x === 303) && y >= 371 && y <= 410) return false;
  // Balcoes do restaurante (2026-12-22; .149 parte
  // interna 3x2, NPCs encostados na parede norte):
  // barreira de madeira em volta do espaco interno
  // de cada um, bem colados com a parede.
  // Cozinheira: interno x=3/5, y=498/499, NPC em
  // (4, 499); laterais x=2 e x=6 (y=497/499) e
  // frente y=497, x=3/5. Garcom espelhado bem no
  // canto: interno x=28/30, y=498/499, NPC em
  // (29, 499); laterais x=27 e x=31 e frente y=497,
  // x=28/30. Ninguem fica dentro do balcao nem atras
  // dele: posicao e evento nessas celulas nao sao
  // validos, em qualquer altura do pulo.
  const protecaoBalcao = (y >= 497 && y <= 499 &&
      (x === 2 || x === 6 || x === 27 || x === 31)) ||
    (y === 497 &&
      ((x >= 3 && x <= 5) || (x >= 28 && x <= 30)));
  const areaBalcao = y >= 498 && y <= 499 &&
    ((x >= 3 && x <= 5) || (x >= 28 && x <= 30));
  if ((protecaoBalcao || areaBalcao) && z < 11) return false;
  // Balcoes do armeiro e do ferreiro (2026-12-22,
  // .155): parte interna 5x2 encostada na parede
  // norte de cada loja, centrada no eixo da porta.
  // Armeiro: interno x=284/288, y=429/430, NPC em
  // (286, 430); frente y=428 x=284/288 e laterais
  // x=283 e x=289, y=428/430. Ferreiro: interno
  // x=312/316, y=429/430, NPC em (314, 430); frente
  // y=428 x=312/316 e laterais x=311 e x=317,
  // y=428/430. Ninguem fica dentro do balcao nem
  // atras dele, em qualquer altura do pulo.
  // .184: lojas no canto nordeste, uma do lado da
  // outra: armeiro x=449/469, ferreiro x=475/495,
  // y=475/495, portas sul x=459/485. Balcoes 5x2 na
  // parede norte: armeiro interno x=457/461,
  // y=493/494, NPC (459, 494), frente y=492 e
  // laterais x=456/462; ferreiro interno x=483/487,
  // NPC (485, 494), laterais x=482/488.
  // .193: lojas coladas com o limite do mapa,
  // coladas nas paredes da cidade, e uma colada
  // na outra, sem respiro: armeiro x=459/479,
  // ferreiro x=480/500, as duas y=480/500, portas
  // sul x=469/490. Balcoes 5x2 na parede norte:
  // armeiro interno x=467/471, y=498/499, NPC
  // (469, 499), frente y=497 e laterais x=466/472;
  // ferreiro interno x=488/492, NPC (490, 499),
  // laterais x=487/493.
  // .220: armeiro e ferreiro trazidos pra oeste e
  // loja de roupas no canto nordeste, as 3 coladas
  // uma na outra e no limite do mapa: armeiro
  // x=438/458, ferreiro x=459/479, roupas x=480/500,
  // y=480/500, portas sul x=448/469/490. Balcoes so
  // no armeiro (interno x=446/450, NPC (448, 499),
  // laterais x=445/451) e no ferreiro (interno
  // x=467/471, NPC (469, 499), laterais x=466/472);
  // a loja de roupas por enquanto sem balcao e sem
  // NPC, particularidade dele depois.
  // .222: 20 por 20 e 20 passos por 20 passos DENTRO,
  // paredes por fora (pedido de Kleyton em
  // 2026-12-24). Armeiro paredes x=425/446, interior
  // x=426/445; ferreiro paredes x=447/468, interior
  // x=448/467; roupas paredes x=469/500, interior
  // 30x20 x=470/499; todas paredes y=479/500,
  // interior y=480/499, portas sul x=436/458/485.
  // Balcoes so no armeiro (interno x=434/438, NPC
  // (436, 499), laterais x=433/439) e no ferreiro
  // (interno x=456/460, NPC (458, 499), laterais
  // x=455/461); roupas sem balcao e sem NPC.
  // Restaurante conferido: interior 30x30 por
  // dentro, x=2/31, y=470/499, paredes por fora.
  const protecaoBalcaoLoja = (y === 497 &&
      ((x >= 434 && x <= 438) ||
       (x >= 456 && x <= 460))) ||
    (y >= 497 && y <= 499 &&
      (x === 433 || x === 439 || x === 455 || x === 461));
  const areaBalcaoLoja = y >= 498 && y <= 499 &&
    ((x >= 434 && x <= 438) || (x >= 456 && x <= 460));
  if ((protecaoBalcaoLoja || areaBalcaoLoja) && z < 11)
    return false;
  // .269: balcao no primeiro andar da loja de
  // personalizacao de roupas com NPC atras, como
  // exatamente no ferreiro e no armeiro, de frente
  // pra porta diretamente (porta x=480, NPC no
  // mesmo eixo em (480, 499), interno x=478/482,
  // y=498/499, frente y=497 e laterais x=477/483),
  // e no segundo andar a mesma coisa, no mesmo
  // lugar. Ninguem fica dentro do balcao nem atras
  // dele, em qualquer altura do pulo, nos dois
  // andares (z < 22). Sem voz, menu ou produtos
  // ainda: logo adicionamos as coisas.
  const protecaoBalcaoPersonalizacao =
    (y === 497 && x >= 478 && x <= 482) ||
    (y >= 497 && y <= 499 && (x === 477 || x === 483));
  const areaBalcaoPersonalizacao =
    y >= 498 && y <= 499 && x >= 478 && x <= 482;
  if ((protecaoBalcaoPersonalizacao ||
      areaBalcaoPersonalizacao) && z < 22)
    return false;
  // .223: elevador no canto nordeste da loja de
  // roupas, interior 5x5 (x=495/499, y=495/499),
  // parede oeste de metal x=494 com abertura em
  // (494, 497), parede sul de metal y=494 e bloco
  // macico ao sul (x=494/499, y=480/493). Ninguem
  // fica dentro da parede de metal nem do bloco;
  // interior do elevador e abertura sao validos.
  // .224: paredes proprias de metal nos quatro
  // lados (x=493/499, y=493/499, entrada em
  // (493, 496): 3 de parede ao sul e 3 ao norte),
  // separadas da parede da loja e do bloco ao sul
  // (x=493/499, y=480/492). Interior 5x5
  // x=494/498, y=494/498 e entrada validos.
  // .246: esquema inteiro mais pra sul, meio da
  // parede leste (cabine y=487/491, paredes
  // y=486/492, porta y=488/490, botao (492, 491)),
  // mesmo la em cima; espaco norte antigo
  // (y=493/499) preenchido com pedra, bloco igual
  // ao do sul (y=480/485).
  const paredeMetalElevador =
    x >= 493 && x <= 499 && y >= 486 && y <= 492 &&
    (x === 493 || x === 499 || y === 486 || y === 492);
  const blocoElevador = x >= 493 && x <= 499 &&
    ((y >= 480 && y <= 485) || (y >= 493 && y <= 499));
  // .225: porta do elevador nos 3 espacos centrais
  // (493, 495/497), segundo andar da loja de roupas
  // igual ao primeiro (piso z=11, paredes z=11/21,
  // telhado z=22, elevador no mesmo lugar com teto
  // z=21, preenchimento no mesmo lugar) e poste de
  // ferro com botao em (492, 499) nos dois andares.
  // Parede/porta do elevador, bloco e poste nao sao
  // lugar de ficar em nenhum dos dois andares;
  // interior da loja e do elevador dos dois andares
  // sao validos.
  const posteElevador = x === 492 && y === 499;
  // .234: barreira de pedra na frente do
  // elevador (492, 493/499) nos dois andares,
  // botao nela em (492, 498); poste saiu. A
  // porta (492/493, 495/497) e valida; a pedra
  // acima dela (z=7 ate o teto) nao e lugar.
  // .242: parede completada pra tras (relato de
  // Kleyton): a fachada desce ate a parede sul da
  // loja (492, 480/499), alinhada com o arco.
  const fachadaElevador = x === 492 &&
    y >= 480 && y <= 499;
  // .228: elevador tecnologico, portas abertas pra
  // entrar e sair andando: a celula da porta
  // (493, 495/497) e lugar valido nos dois andares,
  // na altura da porta de cada um. Parede, bloco e
  // poste continuam invalidos.
  // .235: porta com um passo de x apenas
  // (493, 495/497), pra dentro da barreira; a
  // barreira x=492 e tipo um arco em volta dela,
  // com a abertura (492, 495/497) valida pra
  // passar por baixo do arco e a pedra em volta
  // e por cima de z=7 ate o teto invalida.
  const portaElevador = x === 493 &&
    y >= 488 && y <= 490 &&
    (z <= 6 || (z >= 11 && z <= 17));
  const arcoElevador = x === 492 &&
    y >= 488 && y <= 490 &&
    (z <= 6 || (z >= 11 && z <= 17));
  if (((paredeMetalElevador && !portaElevador) ||
      blocoElevador ||
      (fachadaElevador && !arcoElevador)) && z < 22)
    return false;
  // Templo no topo (paredes x=272/328, y=411/500
  // desde a .185, piso z=30): posicao valida no
  // interior livre (x=273/327, y=412/499, z=30/40 no
  // pulo) e no portal (x=298/302, y=411, z=30/40, dez
  // de altura .161). A base preenche ate o chao da
  // cidade: parede, base e telhado nao sao lugar de
  // ficar, e ninguem fica embaixo do templo.
  // .184: nada debaixo do templo, base macica de
  // pedra do chao ao piso z=30 em todo o retangulo,
  // sem excecao de loja escavada.
  // .185: altar de pedra da escadaria na faixa norte
  // (y=468/499, largura toda por dentro), parede do
  // fundo em y=500. Correcao de Kleyton em
  // 2026-12-23 (.188): os dois niveis sao no mesmo
  // lugar -- plataforma unica com o topo em z=32 na
  // faixa inteira, sem degrau intermediario. Dentro
  // da pedra do altar nao e posicao valida: em cima
  // dele, so no topo z=32 ou no pulo acima.
  const alturaAltar = (x >= 273 && x <= 327 &&
      y >= 468 && y <= 499)
    ? 32 : 30;
  if (x >= 272 && x <= 328 && y >= 411 && y <= 500 &&
      !(x >= 273 && x <= 327 && y >= 412 && y <= 499 &&
        z >= alturaAltar && z <= 40) &&
      !(x >= 298 && x <= 302 && y === 411 &&
        z >= 30 && z <= 40)) return false;
  return true;
}

const servidor = http.createServer((req, res) => {
  req.on('error', () => {});
  res.on('error', () => {});
  const ip = ipDoPedido(req);
  let caminho = '/';
  try { caminho = new URL(req.url, 'http://belora').pathname; } catch (e) { /* generico abaixo */ }
  if (!gastarFicha('req:' + ip, 80, 40, 1)) {
    responder(res, 429, ['ok=0', 'erro=limite']); return;
  }
  if (req.method === 'GET' && caminho === '/') {
    const npc = npcAgora();
    responder(res, 200, ['ok=1', 'servico=Belora online',
      'mundoSegundos=' + mundoSegundosAgora(), 'clima=' + climaAgora(),
      'npcMs=' + npc.ms,
      'npc=' + [npc.x, npc.y, npc.z, npc.superficie, npc.passo,
        npc.matracaCiclo, npc.matracaMs,
        npc.alvoAtivo, npc.alvoX, npc.alvoY].join('|')]);
    return;
  }
  if (req.method !== 'POST' || caminho !== '/estado') {
    responder(res, 404, ['ok=0', 'erro=nao-encontrado']); return;
  }
  const partesCorpo = [];
  let tamanho = 0;
  let grandeDemais = false;
  req.on('data', d => {
    tamanho += d.length;
    if (tamanho > MAX_CORPO) { grandeDemais = true; return; }
    partesCorpo.push(d);
  });
  req.on('end', () => {
    try {
      if (grandeDemais) { responder(res, 413, ['ok=0', 'erro=grande']); return; }
      const corpo = Buffer.concat(partesCorpo).toString('utf8');
      const campo = {};
      const eventosRecebidos = [];
      const linhasCorpo = corpo.split('\n');
      if (linhasCorpo.length > 100) { responder(res, 400, ['ok=0', 'erro=formato']); return; }
      for (const linha of linhasCorpo) {
        const i = linha.indexOf('=');
        if (i <= 0 || i > 32) continue;
        const chave = linha.slice(0, i).trim();
        const valor = linha.slice(i + 1).trim();
        if (chave === 'evento') {
          if (eventosRecebidos.length < MAX_EVENTOS_POR_PEDIDO && valor.length <= 64)
            eventosRecebidos.push(valor);
        } else if (!(chave in campo)) {
          // Mensagem de canal pode ter 5000 caracteres
          // (ate 20000 unidades UTF-16 com caracteres
          // raros); os demais campos continuam curtinhos.
          const teto = (chave === 'conversa' || chave === 'falar'
            || chave === 'gritar' || chave === 'telepatiaMensagem')
            ? MAX_MENSAGEM * 4 : 512;
          if (valor.length <= teto) campo[chave] = valor;
        }
      }
      // Codigo do mundo: comparacao sem vazar tempo, tentativas
      // erradas limitadas por endereco e com pequena espera.
      const falha = falhasCodigo.get(ip);
      if (falha && Date.now() < falha.bloqueadoAte) {
        responder(res, 429, ['ok=0', 'erro=limite']); return;
      }
      if (!codigoConfere(campo.codigo)) {
        const agora = Date.now();
        const f = falha && agora - falha.desde < 600000
          ? falha : {vezes: 0, desde: agora, bloqueadoAte: 0};
        f.vezes++;
        if (f.vezes >= 30) f.bloqueadoAte = agora + 300000;
        falhasCodigo.set(ip, f);
        setTimeout(() => responder(res, 200, ['ok=0', 'erro=codigo']), 250);
        return;
      }
      limpar();
      const protocolo = inteiro(campo.protocolo) || 1;
      let id = campo.id || '';
      let j = jogadores.get(id);
      let sessaoNova = '';
      if (j && protocolo >= 2) {
        // Cliente novo: a sessao so continua com o segredo que
        // o servidor entregou na entrada. Sem ele, nao da para
        // tomar a sessao de outra pessoa.
        const recebido = crypto.createHash('sha256')
          .update(String(campo.sessao || '')).digest();
        if (!j.sessaoHash || !crypto.timingSafeEqual(recebido, j.sessaoHash)) {
          responder(res, 200, ['ok=0', 'erro=sessao']); return;
        }
      }
      if (!j) {
        if (jogadores.size >= MAX_JOGADORES) {
          responder(res, 200, ['ok=0', 'erro=lotado']); return;
        }
        let doMesmoIp = 0;
        for (const o of jogadores.values()) if (o.ip === ip) doMesmoIp++;
        if (doMesmoIp >= MAX_SESSOES_POR_IP) {
          responder(res, 200, ['ok=0', 'erro=limite']); return;
        }
        if (!/^[A-Za-z0-9-]{8,64}$/.test(id)) id = crypto.randomUUID();
        j = {
          id, publico: crypto.randomUUID(), ip,
          nomeBase: 'Jogador', nome: 'Jogador', descricaoFisica: '',
          x: 300, y: 300, z: 0, passo: 0, superficie: 3,
          visto: Date.now(), ultimoEvento: 0, posicaoAceita: false,
          ultimoEventoPos: null, sessaoHash: null, mapa: 'cidade',
          posicaoAceitaEm: 0,
        };
        jogadores.set(id, j);
        if (protocolo >= 2) {
          sessaoNova = crypto.randomBytes(32).toString('base64url');
          j.sessaoHash = crypto.createHash('sha256').update(sessaoNova).digest();
        }
      }
      if (!gastarFicha('sessao:' + id, 60, 30, 1)) {
        responder(res, 429, ['ok=0', 'erro=limite']); return;
      }
      j.ip = ip;
      // Mapa atual (canal Gritar): por enquanto cidade e
      // dentro da lanchonete sao o mesmo mapa. Cliente antigo
      // sem o campo fica em 'cidade'. Mapas futuros separam.
      // Telepatia ligada/desabilitada nas configuracoes
      // da pessoa. Cliente antigo nao manda o campo: sem
      // telepatia, nao recebe (quem mandar ouve ausente).
      // Menu de produtos do algodao doce aberto: pausa o
      // passeio dele para todos (validado pela posicao
      // aceita, pertinho dele, com prazo curto renovado
      // a cada consulta enquanto o menu estiver aberto).
      // Parenteses importam: sem eles, o prazo ativo
      // renovava mesmo com comprandoAlgodao=0 e ele
      // ficava seguindo o jogador para sempre (.124).
      // Cliente abre o menu a menos de cinco passos da
      // grade; aqui uma tolerancia pequena cobre a
      // posicao dele um pouquinho atrasada na rede,
      // para ele parar onde esta e o jogador se
      // aproximar pertinho, igual aos parados.
      if (campo.comprandoAlgodao === '1' && j.posicaoAceita
          && (Math.abs(j.x - npcEstado.x)
                + Math.abs(j.y - npcEstado.y) <= 6
            || (j.comprandoAlgodaoAte
              && Date.now() < j.comprandoAlgodaoAte)))
        j.comprandoAlgodaoAte = Date.now() + 3000;
      else if (campo.comprandoAlgodao === '0')
        j.comprandoAlgodaoAte = 0;
      if ('telepatiaLigada' in campo) {
        j.telepatiaCapaz = true;
        j.telepatiaLigada = campo.telepatiaLigada !== '0';
      }
      const mapaPedido = String(campo.mapa || '').toLowerCase();
      if (/^[a-z0-9-]{1,30}$/.test(mapaPedido)) j.mapa = mapaPedido;
      const nomePedido = textoLimpo(campo.nome, 30);
      if (nomePedido) j.nomeBase = nomePedido;
      // Descricao fisica que a pessoa configurou (.276,
      // pedido de Kleyton em 2026-12-26): vai junto da
      // presenca para o apostrofo do menu de jogadores
      // ler do outro lado. Cliente antigo nao manda o
      // campo e a descricao fica como estava; campo
      // vazio limpa a descricao.
      if ('descricaoFisica' in campo)
        j.descricaoFisica = textoLimpo(campo.descricaoFisica, 300);
      j.nome = nomeDeExibicao(j);
      // Presenca estavel desta pessoa entre reconexoes.
      const chavePresenca = nomeNormalizado(j.nomeBase);
      let presenca = presencas.get(chavePresenca);
      if (!presenca) {
        presenca = {publico: crypto.randomUUID(), visto: Date.now()};
        presencas.set(chavePresenca, presenca);
      }
      presenca.visto = Date.now();
      j.presencaPublico = presenca.publico;
      // Posicao: dentro do mapa e sem teleporte. Andar normal
      // (segurar a 6/s, diagonal, apertar rapido, porta de 2
      // quadrados, pulo e queda) cabe folgado no credito.
      const x = inteiro(campo.x), y = inteiro(campo.y), z = inteiro(campo.z);
      if (posicaoValida(x, y, z)) {
        if (!j.posicaoAceita) {
          j.x = x; j.y = y; j.z = z; j.posicaoAceita = true;
          j.posicaoAceitaEm = Date.now();
        } else {
          // Escadaria e corredor do templo (x=298/302, y=370/410): cada
          // fileira sobe/desce 1 de z num passo so; esse salto
          // de altura andando na escada nao e teleporte e nao
          // paga o custo de altura, senao subir segurando a
          // seta estourava o credito de movimento.
          const naEscada = (xx, yy) => xx >= 298 && xx <= 302 && yy >= 370 && yy <= 410;
          const degrauEscada = naEscada(x, y) && naEscada(j.x, j.y) &&
            Math.abs(y - j.y) <= 1 && Math.abs(z - j.z) <= 2;
          const custo = Math.hypot(x - j.x, y - j.y) +
            (degrauEscada ? 0 : Math.abs(z - j.z) * 0.5);
          if (custo === 0 || gastarFicha('mov:' + id, 36, 18, custo)) {
            j.x = x; j.y = y; j.z = z;
            j.posicaoAceitaEm = Date.now();
          } else if (Date.now() - (j.posicaoAceitaEm || 0) > 3000) {
            // Ressincroniza depois de 3 segundos recusando:
            // rede que tropecou, servidor que reiniciou ou
            // pessoa que atravessou o mapa com os pedidos
            // falhando nao pode ficar com a posicao velha
            // para sempre (presenca e canal Falar usam esta
            // posicao). Teleporte continua custando o balde
            // inteiro e esperando, sem virar caminho livre.
            j.x = x; j.y = y; j.z = z;
            j.posicaoAceitaEm = Date.now();
          }
        }
      }
      const passo = inteiro(campo.passo);
      if (passo !== null && passo >= 0 && passo <= j.passo + 1000) j.passo = passo;
      const superficie = inteiro(campo.superficie);
      if (superficie !== null && SUPERFICIES.has(superficie)) j.superficie = superficie;
      j.visto = Date.now();
      // Eventos posicionais: passo, esbarra, impulso do
      // pulo, pouso, passagem pela porta e sininho, um por
      // acontecimento de verdade, em ritmo de quem joga; o
      // resto e descartado. Formato novo:
      // seq,tipo,x,y,z,extra. Formato antigo de passo
      // (seq,x,y,z,superficie) continua aceito.
      for (const ev of eventosRecebidos) {
        const p = ev.split(',');
        let seqJogador, tipo, ex, ey, ez, extra;
        if (p.length === 6) {
          seqJogador = inteiro(p[0]); tipo = inteiro(p[1]);
          ex = inteiro(p[2]); ey = inteiro(p[3]); ez = inteiro(p[4]);
          extra = inteiro(p[5]);
        } else if (p.length === 5) {
          seqJogador = inteiro(p[0]); tipo = 0;
          ex = inteiro(p[1]); ey = inteiro(p[2]); ez = inteiro(p[3]);
          extra = inteiro(p[4]);
        } else continue;
        if (seqJogador === null || seqJogador <= j.ultimoEvento) continue;
        if (tipo === null || tipo < 0 || tipo > 7) continue;
        // Extra do esbarra e tipo*10+direcao: tipo 10
        // (borracha), tipo 11 (pedra pesada dos muros da
        // cidade, .175) e tipo 12 (vidro grosso fume do
        // teto envidracado do templo, .180) passam de
        // 99, entao o teto e 149 (tipo 13 forro de
        // ardosia .181, tipo 14 telhado por fora .183).
        if (extra === null || extra < 0 || extra > 169) continue; // tipo 15 metal (.223), tipo 16 poste do botao (.225)
        // Portas/campainha/botao do elevador (.248,
        // pedido de Kleyton em 2026-12-25 05:07:
        // quem usa o elevador perto se ouve, porta
        // abrindo e fechando, campainha e botao
        // apertando; no outro andar nada se ouve,
        // lugar diferente, quem recebe confere o
        // andar). Origens atuais do esquema no meio
        // da parede leste (.246): porta abrindo (3)
        // e fechando (6, inclusive fechando de
        // dentro) em (492, 489), campainha (5) em
        // (493, 489) e botao (4) no cantinho
        // (492, 491), nos dois andares. Antes o
        // servidor ainda esperava as coordenadas
        // antigas do canto norte e descartava o
        // som do outro na porta e no botao.
        const eventoElevador = tipo === 4 &&
          ((((extra === 3 || extra === 6) &&
              ex === 492 && ey === 489) ||
            (extra === 5 && ex === 493 && ey === 489) ||
            (extra === 4 && ex === 492 && ey === 491))) &&
          (ez === 0 || ez === 11);
        if (!eventoElevador && !posicaoValida(ex, ey, ez))
          continue;
        // Pagando (tipo 7, .132): so o som de pagamento
        // de quem pagou, para quem estiver perto ouvir
        // posicional. Extra e o vendedor/cozinheira
        // (0, 1, 2 ou 3), no chao e colado em quem
        // pagou (posicao aceita dele no servidor), sem
        // som fantasma longe nem atraves de parede:
        // quem recebe confere o mesmo lado da parede.
        if (tipo === 7 && (extra < 0 || extra > 3 || ez !== 0 ||
            Math.hypot(ex - j.x, ey - j.y) > 6)) continue;
        // Sem trava de distancia do evento anterior (correcao
        // de 2026-12-20, relato de Kleyton: perto da
        // lanchonete ele nao ouvia os passos da Bella nem a
        // porta abrindo e o sininho quando ela entrava). A
        // conferencia antiga recusava para sempre todo evento
        // a mais de 2 passos do ultimo aceito: um unico lote
        // perdido na rede (ou o servidor reiniciando com o
        // contador do cliente ja alto) silenciava passos,
        // porta e sininho ate a pessoa voltar para perto da
        // referencia velha. Evento e so som posicional: a
        // protecao que fica e coordenadas validas, numero
        // sempre crescente (duplicado nao entra de novo) e o
        // limite de ritmo abaixo. Salto grande no numero
        // (sessao nova, lote perdido) vira a nova referencia,
        // sem recusar o resto da sessao.
        j.ultimoEvento = seqJogador;
        if (!gastarFicha('passo:' + id, 36, 18, 1)) continue;
        // Pagando tem limite proprio bem apertado:
        // rajada curta de 3 e depois um a cada 5 s,
        // compra de verdade nunca chega perto disso.
        if (tipo === 7 &&
            !gastarFicha('pagando:' + id, 3, 0.2, 1)) continue;
        j.ultimoEventoPos = {x: ex, y: ey, z: ez};
        eventosPasso.push({seq: ++seqEvento, publico: j.publico,
          x: ex, y: ey, z: ez, tipo, extra,
          superficie: SUPERFICIES.has(extra) ? extra : j.superficie,
          quando: Date.now()});
      }
      while (eventosPasso.length > MAX_EVENTOS_GUARDADOS) eventosPasso.shift();
      const conversa = textoLimpo(campo.conversa, MAX_MENSAGEM);
      if (conversa && gastarMensagem('chat', id, conversa)) {
        conversas.push({publico: j.publico, nome: j.nome, texto: conversa, quando: Date.now()});
        while (conversas.length > MAX_CONVERSAS_GUARDADAS) conversas.shift();
      }
      // Canal Falar: mesma protecao/limite do chat. A posicao
      // guardada e a posicao aceita do jogador no servidor,
      // nunca uma coordenada solta mandada no campo.
      const fala = textoLimpo(campo.falar, MAX_MENSAGEM);
      if (fala && gastarMensagem('falar', id, fala)) {
        falas.push({publico: j.publico, nome: j.nome, x: j.x, y: j.y, z: j.z,
          texto: fala, quando: Date.now()});
        while (falas.length > MAX_CONVERSAS_GUARDADAS) falas.shift();
      }
      // Canal Gritar: mesma protecao/limite do chat, todos
      // ouvem independente da distancia.
      const grito = textoLimpo(campo.gritar, MAX_MENSAGEM);
      if (grito && gastarMensagem('gritar', id, grito)) {
        gritos.push({publico: j.publico, nome: j.nome,
          mapa: j.mapa, texto: grito, quando: Date.now()});
        while (gritos.length > MAX_CONVERSAS_GUARDADAS) gritos.shift();
      }
      // Canal Telepatia: nome do destinatario sem
      // diferenciar maiusculas nem acentos, mensagem ate
      // 5000 caracteres, mesma protecao/limite dos outros
      // canais. So entrega se a pessoa estiver online
      // (vista nos ultimos 15 segundos, como na presenca),
      // com cliente que tem telepatia e com ela ativada.
      const telepatiaPedido = inteiro(campo.telepatiaPedido);
      if (telepatiaPedido !== null && telepatiaPedido > 0) {
        const chavePedido = j.presencaPublico + ':' + telepatiaPedido;
        if (!telepatiaPedidosVistos.has(chavePedido)) {
          telepatiaPedidosVistos.set(chavePedido, Date.now());
          const paraNome = textoLimpo(campo.telepatiaPara, 30);
          const textoTelepatia = textoLimpo(campo.telepatiaMensagem, MAX_MENSAGEM);
          let estado = 'ausente';
          let nomeDestino = paraNome;
          let destinatario = null;
          if (paraNome && textoTelepatia) {
            const chavePara = nomeNormalizado(paraNome);
            for (const o of jogadores.values()) {
              if (o.id === id) continue;
              if (nomeNormalizado(o.nomeBase) !== chavePara) continue;
              if (Date.now() - o.visto > 15000) continue;
              if (!destinatario || o.visto > destinatario.visto)
                destinatario = o;
            }
          }
          if (!j.telepatiaCapaz || j.telepatiaLigada === false) {
            estado = 'propria';
          } else if (destinatario && destinatario.telepatiaCapaz) {
            nomeDestino = destinatario.nomeBase;
            if (destinatario.telepatiaLigada === false) {
              estado = 'desabilitada';
            } else if (!gastarMensagem('telepatia', id, textoTelepatia)) {
              estado = 'limite';
            } else {
              estado = 'ok';
              telepatias.push({seq: ++seqTelepatia,
                paraPresenca: destinatario.presencaPublico,
                deNome: j.nomeBase, texto: textoTelepatia,
                quando: Date.now()});
              while (telepatias.length > MAX_CONVERSAS_GUARDADAS) telepatias.shift();
            }
          }
          telepatiaResultados.push({seq: ++seqTelepatia,
            paraPresenca: j.presencaPublico, pedido: telepatiaPedido,
            estado, nomeDestino, quando: Date.now()});
          while (telepatiaResultados.length > MAX_CONVERSAS_GUARDADAS)
            telepatiaResultados.shift();
        }
      }
      const desde = Math.max(0, inteiro(campo.desdeConversa) || 0);
      const desdeEvento = Math.max(0, inteiro(campo.desdeEvento) || 0);
      const desdeFalar = Math.max(0, inteiro(campo.desdeFalar) || 0);
      const desdeGritar = Math.max(0, inteiro(campo.desdeGritar) || 0);
      const desdeTelepatia = Math.max(0, inteiro(campo.desdeTelepatia) || 0);
      const desdeTelepatiaResultado = Math.max(0,
        inteiro(campo.desdeTelepatiaResultado) || 0);
      const npc = npcAgora();
      const linhas = ['ok=1', 'id=' + id,
        'mundoSegundos=' + mundoSegundosAgora(),
        'clima=' + climaAgora(),
        // Relogio e posicao do NPC vendedor de algodao
        // doce: os dois clientes sincronizam por aqui e
        // veem o mesmo vendedor andando pela praca.
        'npcMs=' + npc.ms,
        'npc=' + [npc.x, npc.y, npc.z, npc.superficie, npc.passo,
          npc.matracaCiclo, npc.matracaMs,
          npc.alvoAtivo, npc.alvoX, npc.alvoY].join('|')];
      if (sessaoNova) linhas.push('sessao=' + sessaoNova);
      // Os outros aparecem so pelo apelido publico da
      // presenca: o identificador interno nunca vaza para
      // outro jogador. Uma linha por pessoa, com os dados
      // da sessao vista mais recentemente, e so quem foi
      // visto nos ultimos 15 segundos: sessao antiga de
      // quem reconectou nao duplica a pessoa na lista, e
      // quem saiu some da lista sem esperar os 60 segundos
      // da limpeza. Reconectar mantem o mesmo apelido de
      // presenca, entao o outro nao anuncia a entrada de
      // novo.
      const maisRecentePorPessoa = new Map();
      for (const o of jogadores.values()) {
        if (Date.now() - o.visto > 15000) continue;
        const chave = nomeNormalizado(o.nomeBase);
        const atual = maisRecentePorPessoa.get(chave);
        if (!atual || o.visto > atual.visto)
          maisRecentePorPessoa.set(chave, o);
      }
      for (const o of maisRecentePorPessoa.values()) {
        if (o.id === id) continue;
        if (nomeNormalizado(o.nomeBase) ===
            nomeNormalizado(j.nomeBase)) continue;
        linhas.push('jogador=' + [o.presencaPublico || o.publico,
          o.nomeBase, o.x, o.y, o.z, o.passo, o.superficie,
          o.descricaoFisica || ''].join('|'));
      }
      let eventosEnviados = 0;
      for (const e of eventosPasso) {
        if (e.publico !== j.publico && e.seq > desdeEvento && eventosEnviados < 200) {
          linhas.push('eventoPasso=' + [e.seq, e.publico, e.x, e.y, e.z, e.superficie, e.tipo || 0, e.extra || 0, e.quando].join('|'));
          eventosEnviados++;
        }
      }
      let conversasEnviadas = 0;
      let caracteresConversa = 0;
      for (const c of conversas) {
        if (c.publico === j.publico || c.quando <= desde
            || conversasEnviadas >= 50) continue;
        if (conversasEnviadas > 0 && caracteresConversa
            + c.texto.length > MAX_CARACTERES_RESPOSTA_CANAL) break;
        linhas.push('conversa=' + [c.quando, c.nome, c.texto].join('|'));
        conversasEnviadas++;
        caracteresConversa += c.texto.length;
      }
      let falasEnviadas = 0;
      let caracteresFala = 0;
      for (const f of falas) {
        if (f.publico === j.publico || f.quando <= desdeFalar || falasEnviadas >= 50) continue;
        if (falasEnviadas > 0 && caracteresFala
            + f.texto.length > MAX_CARACTERES_RESPOSTA_CANAL) break;
        // Ate 20 passos, inclusive, ouve o canal Falar;
        // mais de 20 nao recebe som nem mensagem. O
        // cliente confere de novo e posiciona o som em 3D.
        const distancia = Math.hypot(f.x - j.x, f.y - j.y, f.z - j.z);
        if (distancia > 20) continue;
        linhas.push('fala=' + [f.quando, f.nome, f.x, f.y, f.z, f.texto].join('|'));
        falasEnviadas++;
        caracteresFala += f.texto.length;
      }
      let gritosEnviados = 0;
      let caracteresGrito = 0;
      for (const g of gritos) {
        if (g.publico === j.publico || g.quando <= desdeGritar || gritosEnviados >= 50) continue;
        if ((g.mapa || 'cidade') !== j.mapa) continue;
        if (gritosEnviados > 0 && caracteresGrito
            + g.texto.length > MAX_CARACTERES_RESPOSTA_CANAL) break;
        linhas.push('grito=' + [g.quando, g.nome, g.texto].join('|'));
        gritosEnviados++;
        caracteresGrito += g.texto.length;
      }
      // Telepatia recebida: somente para o destinatario
      // (mesma presenca estavel entre reconexoes), nunca
      // para quem estiver perto nem para o resto do mundo.
      let telepatiasEnviadas = 0;
      let caracteresTelepatia = 0;
      for (const t of telepatias) {
        if (t.paraPresenca !== j.presencaPublico
            || t.seq <= desdeTelepatia || telepatiasEnviadas >= 50) continue;
        if (telepatiasEnviadas > 0 && caracteresTelepatia
            + t.texto.length > MAX_CARACTERES_RESPOSTA_CANAL) break;
        linhas.push('telepatiaRecebida=' + [t.seq, t.deNome, t.texto].join('|'));
        telepatiasEnviadas++;
        caracteresTelepatia += t.texto.length;
      }
      // Resultado da telepatia que eu mandei: somente para
      // quem mandou.
      for (const r of telepatiaResultados) {
        if (r.paraPresenca !== j.presencaPublico
            || r.seq <= desdeTelepatiaResultado) continue;
        linhas.push('telepatiaResultado=' +
          [r.seq, r.pedido, r.estado, r.nomeDestino].join('|'));
      }
      // Saida limpa (.251, pedido de Kleyton em
      // 2026-12-25 06:10): atualizando pelo F2 com
      // varias pessoas conectadas, o jogo salva,
      // avisa que esta saindo, fecha e abre de novo.
      // A presenca some na hora pros outros, sem
      // esperar os 15 segundos de silencio, e a
      // sessao antiga nao fica presa na lista. Se
      // outra sessao da mesma pessoa continua ativa,
      // a presenca dela fica. Cliente antigo nunca
      // manda sair e continua como sempre.
      if (campo.sair === '1') {
        j.visto = Date.now() - 20000;
        let outraSessaoAtiva = false;
        for (const o of jogadores.values()) {
          if (o.id !== id
              && nomeNormalizado(o.nomeBase) === chavePresenca
              && Date.now() - o.visto <= 15000)
            outraSessaoAtiva = true;
        }
        if (!outraSessaoAtiva && presenca)
          presenca.visto = Date.now() - 20000;
        linhas.push('saiu=1');
      }
      responder(res, 200, linhas);
    } catch (e) {
      responder(res, 400, ['ok=0', 'erro=formato']);
    }
  });
});
// Conexao reaproveitada por mais tempo: o cliente consulta
// a cada 100 ms e nao precisa refazer a ligacao segura a
// cada consulta (2026-12-19, conexao lenta no gratuito).
servidor.headersTimeout = 70000;
servidor.requestTimeout = 10000;
servidor.keepAliveTimeout = 65000;
servidor.maxConnections = 200;
servidor.on('clientError', (err, socket) => { try { socket.destroy(); } catch (e) {} });
if (require.main === module)
  servidor.listen(PORT, () => console.log('Belora online na porta ' + PORT));
module.exports = {npcAgora, npcUmPasso, npcNovoDestino,
  npcCelulaLivre, npcEstado, NPC_PASSO_MS, jogadores};
