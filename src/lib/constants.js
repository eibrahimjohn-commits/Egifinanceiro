export const FORMAS_PAGAMENTO = [
  { value: "vale", label: "Vale" },
  { value: "dinheiro", label: "Dinheiro" },
  { value: "pix_ted", label: "PIX/TED" },
  { value: "deposito", label: "Depósito" },
  { value: "conta_terceiros", label: "Conta de 3º" },
  { value: "cheque", label: "Cheque" },
  { value: "boleto", label: "Boleto" },
];

// Formas que são creditadas imediatamente como recebidas ao lançar o pedido
// (cheque conta como recebido pois já está fisicamente em mãos, mesmo com data
// futura; conta de 3º também, pois já entrou o dinheiro, só precisa saber de quem).
// PIX/TED e Depósito ficam de fora — precisam de conferência no extrato antes de
// contar como recebido, por isso sempre passam por Vales primeiro.
export const FORMAS_RECEBIMENTO_IMEDIATO = ["dinheiro", "cheque", "conta_terceiros"];

// Formas que precisam de confirmação futura (checar no extrato) antes de
// contar como realmente recebidas — nunca vão direto pra Recebidos.
export const FORMAS_QUE_PRECISAM_CONFIRMACAO = ["pix_ted", "deposito"];

// Um pedido recém-lançado pode ir direto pra Recebidos (sem passar por Vales)
// quando: sobrou 5% ou menos em aberto E nenhuma das formas de pagamento usadas
// é PIX/Depósito (essas sempre precisam de confirmação futura no extrato).
// A tolerância de 5% é parametrizável: pedido que já leva desconto não pode
// ganhar uma "folga" de 5% por cima (seria desconto em cima de desconto), então
// quem chama passa uma tolerância mínima nesse caso.
export function podeIrDireitoParaRecebidos(percentualAberto, formasPagamento, toleranciaPct = 5.0001) {
  const temFormaQuePrecisaConfirmar = formasPagamento.some((f) => FORMAS_QUE_PRECISAM_CONFIRMACAO.includes(f.tipo));
  return percentualAberto <= toleranciaPct && !temFormaQuePrecisaConfirmar;
}

// Divide um valor total em N parcelas iguais, ajustando centavos na última parcela.
export function dividirValorIgualmente(valorTotal, numParcelas) {
  const total = Math.round(Number(valorTotal) * 100);
  const n = Math.max(1, Number(numParcelas) || 1);
  const base = Math.floor(total / n);
  const resto = total - base * n;
  const valores = Array.from({ length: n }, (_, i) => base + (i < resto ? 1 : 0));
  return valores.map((v) => v / 100);
}

// Gera as datas das parcelas do cheque, igualmente espaçadas entre hoje e o prazo do último cheque.
// Data local (não UTC) daqui a N dias, no formato AAAA-MM-DD. Usar
// toISOString direto dava o dia seguinte depois das 21h (fuso de Brasília).
export function dataDaquiDias(dias, base = new Date()) {
  // dias pode chegar NaN (ex: vindo de uma data ainda inválida/vazia sendo
  // digitada) — sem essa guarda, toISOString() de uma Data inválida
  // derrubava a tela inteira (sem ErrorBoundary, um erro de render em
  // qualquer componente apaga a página toda). Nesse caso trata como 0 dias.
  const diasSeguro = Number.isFinite(dias) ? dias : 0;
  const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + diasSeguro);
  const tz = d.getTimezoneOffset() * 60000;
  return new Date(d - tz).toISOString().slice(0, 10);
}

// true se a string representa uma data válida (o campo de data pode chegar
// vazio ou pela metade enquanto o usuário ainda está digitando).
function dataValida(iso) {
  return Boolean(iso) && !Number.isNaN(new Date(iso + "T00:00:00").getTime());
}

// Prazo padrão do último cheque: 30 dias por folha (1 folha = 30 dias,
// 4 folhas = 120 dias -> cheques pra 30/60/90/120).
export function prazoPadraoUltimoCheque(numFolhas) {
  const n = Math.max(1, Number(numFolhas) || 1);
  return dataDaquiDias(30 * n);
}

// O primeiro cheque vai sempre pra 30 dias (ou pro prazo final, se ele for
// menor que 30). Os demais ficam espaçados igualmente até o prazo do último.
export function calcularParcelasCheque(prazoUltimoCheque, numFolhas, valorTotal) {
  const n = Math.max(1, Number(numFolhas) || 1);
  const valores = dividirValorIgualmente(valorTotal, n);
  const hoje = new Date();
  const hojeMeiaNoite = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate());
  // Prazo ainda vazio/inválido (usuário apagou o campo pra redigitar): usa o
  // padrão de 30 dias por folha nesse meio-tempo, em vez de travar a tela —
  // assim que uma data válida for digitada, volta a calcular normalmente.
  const prazoSeguro = dataValida(prazoUltimoCheque) ? prazoUltimoCheque : prazoPadraoUltimoCheque(n);
  const dataFinal = new Date(prazoSeguro + "T00:00:00");
  const diasAteFinal = Math.max(0, Math.round((dataFinal - hojeMeiaNoite) / 86400000));
  const diasPrimeiro = Math.min(30, diasAteFinal);
  const passo = n > 1 ? (diasAteFinal - diasPrimeiro) / (n - 1) : 0;

  return valores.map((valor, i) => {
    const dias = n > 1 ? diasPrimeiro + Math.round(passo * i) : diasAteFinal;
    return { numero: i + 1, valor, data: dataDaquiDias(dias, hojeMeiaNoite) };
  });
}

// Editar a data da PRIMEIRA ou da ÚLTIMA folha redistribui as do meio
// igualmente entre as duas (valores ficam como estão). Folha do meio muda só
// ela. Se a primeira passar da última (ou vice-versa), a outra ponta é
// empurrada mantendo 30 dias por folha.
export function redistribuirDatasCheque(parcelas, index, novaData) {
  const n = parcelas.length;
  if (!dataValida(novaData) || n === 0) return parcelas;
  const ultimo = n - 1;
  if (n === 1 || (index !== 0 && index !== ultimo)) {
    return parcelas.map((p, i) => (i === index ? { ...p, data: novaData } : p));
  }
  const paraData = (iso) => new Date(iso + "T00:00:00");
  let primeira = index === 0 ? novaData : parcelas[0].data;
  let final = index === ultimo ? novaData : parcelas[ultimo].data;
  if (paraData(final) < paraData(primeira)) {
    if (index === 0) final = dataDaquiDias(30 * ultimo, paraData(primeira));
    else primeira = dataDaquiDias(-30 * ultimo, paraData(final));
  }
  const totalDias = Math.round((paraData(final) - paraData(primeira)) / 86400000);
  return parcelas.map((p, i) => ({
    ...p,
    data: i === ultimo ? final : dataDaquiDias(Math.round((totalDias * i) / ultimo), paraData(primeira)),
  }));
}

export const ESTADOS_BR = [
  "AC","AL","AP","AM","BA","CE","DF","ES","GO","MA","MT","MS","MG","PA","PB",
  "PR","PE","PI","RJ","RN","RS","RO","RR","SC","SP","SE","TO",
];

// Rótulo em português de uma forma de pagamento, incluindo "legado" (dados
// importados da planilha antiga, que não é uma opção selecionável no
// formulário mas aparece nos registros históricos).
export function labelFormaPagamento(tipo) {
  if (tipo === "legado") return "Legado";
  return FORMAS_PAGAMENTO.find((f) => f.value === tipo)?.label || tipo || "(sem forma)";
}

export function formatCurrency(value) {
  const n = Number(value) || 0;
  return n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

export function formatDate(dateStr) {
  if (!dateStr) return "-";
  const d = typeof dateStr === "string" ? new Date(dateStr + "T00:00:00") : dateStr;
  return d.toLocaleDateString("pt-BR");
}

// Um pedido em aberto é considerado atrasado se tiver parcela(s) de cheque
// cuja data já passou (assumindo que ainda não foi baixado).
// Atraso agora é baseado no Prazo de pagamento do cliente (dias corridos a partir da
// data do pedido), não mais nas parcelas de cheque — cheque já conta como recebido
// (fica em Recebidos), então não deve ser motivo de "atraso".
// Estrutura de checkpoints de cobrança a partir do prazo do cliente (em dias):
// - sem prazo / "À vista" (0 dias): só 1 checkpoint, com 1 semana de tolerância
//   antes de considerar atrasado (dá tempo do cheque/depósito compensar etc.)
// - "30 dias" (30): 1 checkpoint só, no dia 30, exigindo 100% pago.
// - "30 e 60 dias" (60): 2 checkpoints — no dia 30 espera pelo menos a metade
//   paga (usamos 40% em vez de 50% pra dar uma margem de erro), no dia 60
//   espera 100%.
// - "30, 60 e 90 dias" (90): 3 checkpoints, seguindo a mesma lógica (ideal
//   dividido em partes iguais, com 10 pontos percentuais de margem em cada
//   checkpoint intermediário; o último sempre exige 100%).
const DIAS_TOLERANCIA_A_VISTA = 7;
const MARGEM_PERCENTUAL_CHECKPOINT = 10;

function checkpointsDoPrazo(prazoDias, prazoModelo) {
  // Se o cliente tem um modelo de prazo escolhido, usamos os pontos de
  // cobrança dele. Isso é o que permite prazos como "Entrada + 30 e 60",
  // que não dá pra descrever só com um número de dias.
  const opcao = prazoModelo ? OPCOES_PRAZO.find((o) => o.id === prazoModelo) : null;
  if (opcao) {
    return opcao.checkpoints.map(([dias, percentualMinimo]) => ({ dias, percentualMinimo }));
  }

  // Sem modelo definido, caímos no comportamento por número de dias. Prazo
  // ausente ou zero conta como "à vista": 1 semana de tolerância. Como o prazo
  // é lido do cadastro ATUAL do cliente, basta preencher lá depois que os
  // pedidos antigos dele passam a ser avaliados pelo prazo correto.
  const dias = Number(prazoDias);
  if (!dias || dias <= 0) {
    return [{ dias: DIAS_TOLERANCIA_A_VISTA, percentualMinimo: 100 }];
  }
  const numPassos = Math.max(1, Math.round(dias / 30));
  const checkpoints = [];
  for (let i = 1; i <= numPassos; i++) {
    const ehUltimo = i === numPassos;
    checkpoints.push({
      dias: (dias / numPassos) * i,
      percentualMinimo: ehUltimo ? 100 : Math.max(0, (i / numPassos) * 100 - MARGEM_PERCENTUAL_CHECKPOINT),
    });
  }
  return checkpoints;
}

// Um pedido pode ser marcado como "conferido" — some da lista de atrasados por
// 24h, pra quem já ligou/cobrou não ficar vendo o mesmo nome no dia seguinte.
export function estaConferido(pedido) {
  if (!pedido?.conferidoAte) return false;
  return new Date(pedido.conferidoAte).getTime() > Date.now();
}

// Descobre qual é a PRIMEIRA compra ainda em aberto de um pedido, aplicando os
// pagamentos em ordem cronológica (o dinheiro que entra quita primeiro as
// compras mais antigas). É essa data que vale pra contar atraso — não a data do
// pedido inteiro.
//
// Exemplo: comprou em 01/08, pagou metade; comprou de novo em 01/09. Como a
// metade paga cobre a compra de 01/08 inteira, a referência de atraso passa a
// ser 01/09, não 01/08. Assim o cliente não fica marcado como atrasado por uma
// compra que ele já quitou.
export function situacaoEmAbertoDoPedido(pedido) {
  const itens = [...(pedido.itens || [])]
    .filter((it) => it.data)
    .sort((a, b) => String(a.data).localeCompare(String(b.data)));

  const pago = valorPagoDoPedido(pedido);

  // Pedido sem itens detalhados (legado): cai pro comportamento antigo, usando
  // a data e o total do pedido como um bloco só.
  if (itens.length === 0) {
    const total = valorDevidoDoPedido(pedido);
    if (total <= 0 || pago >= total - 0.01) return null;
    return { dataRef: pedido.data, percentualPago: (pago / total) * 100 };
  }

  let credito = pago;
  let idxPrimeiroAberto = -1;
  for (let i = 0; i < itens.length; i++) {
    const v = Number(itens[i].valor) || 0;
    if (credito >= v - 0.01) { credito -= v; continue; }
    idxPrimeiroAberto = i;
    break;
  }
  if (idxPrimeiroAberto === -1) return null; // tudo quitado

  const restantes = itens.slice(idxPrimeiroAberto);
  const totalRestante = restantes.reduce((s, it) => s + (Number(it.valor) || 0), 0);
  const percentualPago = totalRestante > 0 ? (credito / totalRestante) * 100 : 100;

  return { dataRef: itens[idxPrimeiroAberto].data, percentualPago, totalRestante };
}

// `clienteAtual` é opcional: quando informado, o prazo vem do cadastro de hoje
// em vez da cópia congelada no pedido. Assim, preencher o prazo de um cliente
// passa a valer também pros pedidos antigos dele, sem precisar reeditar cada um.
export function pedidoEstaAtrasado(pedido, clienteAtual) {
  if (pedido.arquivado) return false;
  if (estaConferido(pedido)) return false;

  const situacao = situacaoEmAbertoDoPedido(pedido);
  if (!situacao || !situacao.dataRef) return false;

  const prazoBruto = clienteAtual?.prazo ?? pedido.clientePrazo;
  const modelo = clienteAtual?.prazoModelo ?? pedido.clientePrazoModelo;
  const checkpoints = checkpointsDoPrazo(prazoBruto, modelo);

  const diasPassados = (Date.now() - new Date(situacao.dataRef + "T00:00:00").getTime()) / 86400000;
  return checkpoints.some((cp) => diasPassados >= cp.dias && situacao.percentualPago + 0.01 < cp.percentualMinimo);
}

// Extrai o percentual numérico de um texto livre de desconto, ex: "5% à vista" -> 5
export function parseDescontoPercent(texto) {
  if (!texto) return 0;
  const match = String(texto).match(/([\d]+(?:[.,]\d+)?)\s*%/);
  if (!match) return 0;
  return parseFloat(match[1].replace(",", "."));
}

// Valor efetivamente devido pelo cliente, já descontado o percentual de desconto (se houver).
export function calcularValorDevido(valorBruto, descontoTexto) {
  const percent = parseDescontoPercent(descontoTexto);
  return Number(valorBruto) * (1 - percent / 100);
}

// Uma compra (item) pode ter um "valorFinal" informado à mão: o valor já com
// desconto, digitado no lançamento do pedido. Quando existe, ele manda sobre o
// percentual de desconto do pedido, só pra aquela compra. Sem ele, vale o
// percentual do pedido (comportamento de sempre).
export function itemTemValorFinal(it) {
  const f = it?.valorFinal;
  return f !== undefined && f !== null && f !== "" && Number.isFinite(Number(f));
}

// Valor de UMA compra já com desconto.
export function valorItemComDesconto(pedido, it) {
  if (itemTemValorFinal(it)) return Number(it.valorFinal);
  return calcularValorDevido(it?.valor, pedido?.desconto);
}

// Valor devido de uma lista de compras: soma o valor final de cada uma. Sem
// nenhum valor final manual, usa a mesma conta de antes (soma bruta x desconto)
// pra não mudar nenhum número já existente.
export function calcularValorDevidoDosItens(itens, descontoTexto) {
  const lista = itens || [];
  if (!lista.some(itemTemValorFinal)) {
    return calcularValorDevido(lista.reduce((s, it) => s + (Number(it.valor) || 0), 0), descontoTexto);
  }
  return lista.reduce((s, it) => s + valorItemComDesconto({ desconto: descontoTexto }, it), 0);
}

// Opções fixas de prazo — o valor salvo continua sendo um número de dias
// (o "prazo final" da condição), pra não quebrar nada que já lê esse campo
// (atraso, previsão de recebimento em 30 dias etc.)
// Cada modelo de prazo define seus próprios pontos de cobrança:
// [dias após a compra, % mínimo que já deveria ter sido pago].
// O último ponto sempre exige 100%. Nos intermediários deixamos ~10 pontos
// percentuais de folga sobre o ideal, pra dar margem de erro (ex: no "30 e 60",
// no dia 30 o ideal seria 50% pago, mas só cobramos a partir de 40%).
// "Entrada" é tratada como uma parcela que vence em 7 dias.
export const OPCOES_PRAZO = [
  { id: "avista", label: "À vista", dias: 0, checkpoints: [[7, 100]] },
  { id: "30", label: "30 dias", dias: 30, checkpoints: [[30, 100]] },
  { id: "entrada30", label: "Entrada + 30 dias", dias: 30, checkpoints: [[7, 40], [30, 100]] },
  { id: "30-60", label: "30 e 60 dias", dias: 60, checkpoints: [[30, 40], [60, 100]] },
  { id: "entrada30-60", label: "Entrada + 30 e 60 dias", dias: 60, checkpoints: [[7, 23], [30, 57], [60, 100]] },
  { id: "30-45-60", label: "30, 45 e 60 dias", dias: 60, checkpoints: [[30, 23], [45, 57], [60, 100]] },
  { id: "30-60-90", label: "30, 60 e 90 dias", dias: 90, checkpoints: [[30, 23], [60, 57], [90, 100]] },
];

export function opcaoPrazoPorId(id) {
  return OPCOES_PRAZO.find((o) => o.id === id) || null;
}

// Descobre qual opção do dropdown corresponde ao que está gravado. Prioriza o
// modelo salvo (prazoModelo); sem ele (cadastro antigo, de antes desse campo
// existir), tenta achar pelo número de dias — pegando a opção "simples"
// (sem entrada) quando há mais de uma com o mesmo prazo final, pra não supor
// "Entrada" em dados antigos que nunca tiveram esse conceito.
export function idPrazoAtual(prazoModelo, prazoDias) {
  if (prazoModelo && OPCOES_PRAZO.some((o) => o.id === prazoModelo)) return prazoModelo;
  if (prazoDias === undefined || prazoDias === null || prazoDias === "") return "";
  const opcao = OPCOES_PRAZO.find((o) => o.dias === Number(prazoDias));
  return opcao ? opcao.id : "";
}

// O desconto sempre foi guardado como um texto livre (ex: "5% à vista" ou
// "5% fixo"), pra não quebrar o parser que já existe (parseDescontoPercent).
// Essas duas funções só separam a edição em dois campos (número + condição)
// e remontam esse mesmo formato de texto ao salvar.
export function parseDescontoCampos(texto) {
  const match = String(texto || "").match(/([\d]+(?:[.,]\d+)?)\s*%/);
  const numero = match ? match[1].replace(",", ".") : "";
  const condicao = /fixo/i.test(texto || "") ? "fixo" : "avista";
  return { numero, condicao };
}
export function montarDescontoTexto(numero, condicao) {
  if (!numero) return "";
  return `${numero}% ${condicao === "fixo" ? "fixo" : "à vista"}`;
}

// Dias limite pra uma condição "à vista" ainda dar direito ao desconto.
const PRAZO_MAXIMO_DESCONTO_AVISTA = 7;

// Avalia se o pagamento de um pedido é "à vista" — o que importa pro desconto
// condicional "à vista" não é o prazo cadastrado do cliente, e sim QUANDO o
// dinheiro de fato entra, forma por forma, a partir da data do pedido:
// - dinheiro, PIX/TED, depósito e conta de 3º: entram na hora (à vista);
// - cheque: à vista só se TODAS as folhas vencem em até 7 dias do pedido;
// - vale e boleto: sem data de entrada próxima (a prazo) — tiram o à vista.
// Tudo ou nada: basta uma forma passar de 7 dias pra o pedido inteiro deixar
// de ser à vista. Sem nenhuma forma preenchida ainda, conta como à vista.
// formas: [{ tipo, datas: ["YYYY-MM-DD", ...] }] (datas só pra cheque).
export function avaliarPagamentoAVista(formas, dataPedido) {
  const base = new Date((dataPedido || todayISO()) + "T00:00:00");
  let diasMaximo = 0;
  let temFormaSemData = false;
  (formas || []).forEach((f) => {
    if (f.tipo === "vale" || f.tipo === "boleto") { temFormaSemData = true; return; }
    if (f.tipo !== "cheque") return; // entra na hora
    (f.datas || []).forEach((d) => {
      const dias = Math.round((new Date(d + "T00:00:00") - base) / 86400000);
      // data ainda inválida (usuário digitando): não conta como à vista
      diasMaximo = Number.isFinite(dias) ? Math.max(diasMaximo, dias) : Infinity;
    });
  });
  const aVista = !temFormaSemData && diasMaximo <= PRAZO_MAXIMO_DESCONTO_AVISTA;
  return { aVista, diasMaximo: Number.isFinite(diasMaximo) ? diasMaximo : null, temFormaSemData };
}

// Decide se o desconto padrão do cliente vale PRA ESSE pedido específico:
// - condição "fixo" -> sempre vale.
// - condição "à vista" -> só vale se o pagamento desse pedido for à vista
//   (ver avaliarPagamentoAVista: formas com entrada em até 7 dias).
// Retorna o texto de desconto a gravar no pedido — vazio quando não se aplica,
// pra não gravar um desconto que na prática não valeu dessa vez.
export function descontoAplicavelAoPedido(descontoPadrao, pagamentoAVista) {
  const { numero, condicao } = parseDescontoCampos(descontoPadrao);
  if (!numero) return "";
  if (condicao === "fixo") return descontoPadrao;
  return pagamentoAVista ? descontoPadrao : "";
}

// Fonte única de verdade pro "valor total" de um pedido: sempre a soma dos
// itens (compras) daquele pedido, com o desconto aplicado — nunca um campo
// solto que possa ficar desatualizado ou divergir do que está listado em
// "Compras". Pedidos sem itens (não deveria acontecer, mas por segurança)
// caem pro campo valor/valorDevido gravado.
// PROTEÇÃO DE DADOS — só pedidos marcados com `calculoAoVivo` têm o total
// recalculado a partir dos itens. Todo pedido antigo (importado da planilha ou
// criado antes dessa regra existir) NÃO tem essa marca, então usa o valor que
// está gravado e nunca mais muda sozinho por causa de mudança de lógica.
// Quando alguém edita um item/pagamento de um pedido antigo, aí sim ele passa a
// ser marcado como "ao vivo" — porque foi uma alteração deliberada, não um
// efeito colateral de deploy.
export function valorDevidoDoPedido(p) {
  if (p.calculoAoVivo && p.itens?.length > 0) {
    return calcularValorDevidoDosItens(p.itens, p.desconto);
  }
  return Number(p.valorDevido ?? p.valor) || 0;
}

// Mesma filosofia do valorDevidoDoPedido, mas pro lado do que já foi pago:
// sempre a soma do que realmente está registrado — nunca um contador solto.
// Importante: PIX/Depósito confirmado NÃO entra aqui pela formasPagamento,
// porque confirmar sempre cria uma entrada correspondente em "pagamentos"
// (ver confirmarFormaPagamento) — contar os dois lados duplicaria o valor.
// Só dinheiro/cheque/conta de 3º contam direto pela formasPagamento, porque
// esses nunca geram uma entrada em "pagamentos" (já são recebidos na hora).
export function valorPagoDoPedido(p) {
  if (!p.calculoAoVivo) return Number(p.valorPago) || 0;
  const dasFormas = (p.formasPagamento || []).reduce((s, f) => {
    if (FORMAS_RECEBIMENTO_IMEDIATO.includes(f.tipo)) return s + (Number(f.valor) || 0);
    return s;
  }, 0);
  const dasBaixas = (p.pagamentos || []).reduce((s, pg) => s + (Number(pg.valor) || 0), 0);
  return dasFormas + dasBaixas;
}

// Saldo em aberto de um pedido = valor total (soma das compras, já com
// desconto) - o que já foi pago.
export function saldoDoPedido(p) {
  return valorDevidoDoPedido(p) - valorPagoDoPedido(p);
}

export const CONTAS_PADRAO = [
  "Itaú - EGIJJ",
  "Bradesco - EGIJJ",
  "Bradesco - EGI",
  "Stone - EGIJJ",
  "Terceiros",
];

export function todayISO() {
  const d = new Date();
  const tz = d.getTimezoneOffset() * 60000;
  return new Date(d - tz).toISOString().slice(0, 10);
}

// Gera o link do WhatsApp com o número já formatado (adiciona 55 se faltar) e a
// mensagem de reengajamento pronta pro cliente inativo.
// Números de celular brasileiro ganharam o 9º dígito entre 2012 e 2016 — muito
// cadastro antigo ainda guarda o número "raiz", sem esse 9 na frente. Esse
// número velho não entrega mensagem no WhatsApp de verdade (o app espera o
// formato completo). Aqui a gente detecta pelo primeiro dígito do número
// local: celular sempre começa com 6, 7, 8 ou 9; fixo começa com 2 a 5.
//   8 dígitos começando com 6-9 -> celular antigo, sem o 9 -> adiciona
//   9 dígitos começando com 9   -> celular já certo -> não mexe
//   8 dígitos começando com 2-5 -> fixo -> não mexe (fixo não tem 9º dígito)
// Sem DDD reconhecível (menos de 10 dígitos), devolve o número original sem
// arriscar montar um DDD errado.
export function normalizarTelefone(numeroBruto) {
  let digitos = String(numeroBruto || "").replace(/\D/g, "");
  if (!digitos) return { numero: "", ajustado: false };

  // tira o DDI 55 se já vier com ele, pra trabalhar só com DDD + local
  if (digitos.length > 11 && digitos.startsWith("55")) digitos = digitos.slice(2);

  if (digitos.length < 10 || digitos.length > 11) {
    return { numero: numeroBruto, ajustado: false }; // formato não reconhecível, não mexe
  }

  const ddd = digitos.slice(0, 2);
  let local = digitos.slice(2);
  let ajustado = false;

  if (local.length === 8 && /^[6-9]/.test(local)) {
    local = "9" + local;
    ajustado = true;
  }

  const formatado = local.length === 9
    ? `(${ddd}) ${local[0]}${local.slice(1, 5)}-${local.slice(5)}`
    : `(${ddd}) ${local.slice(0, 4)}-${local.slice(4)}`;

  return { numero: formatado, ajustado };
}

// Fixo = número local de 8 dígitos começando com 2 a 5 (celular sempre
// começa com 6-9 e, depois da normalização, tem 9 dígitos).
export function ehTelefoneFixo(numero) {
  let digitos = String(numero || "").replace(/\D/g, "");
  if (digitos.length > 11 && digitos.startsWith("55")) digitos = digitos.slice(2);
  if (digitos.length !== 10) return false;
  return /^[2-5]/.test(digitos.slice(2));
}

export function linkLigar(numero) {
  let digitos = String(numero || "").replace(/\D/g, "");
  if (digitos.length <= 11) digitos = "55" + digitos;
  return `tel:+${digitos}`;
}

// Primeiro nome pra mensagem: corta no "/" ou " - " (grupos tipo
// "Rose/Alice/Wellington MG"), pega a primeira palavra e ajusta a caixa
// ("MARIA DO SOCORRO" -> "Maria").
export function primeiroNome(nome) {
  const trecho = String(nome || "").split(/\/| - /)[0].trim();
  const palavra = trecho.split(/\s+/)[0] || "";
  return palavra ? palavra.charAt(0).toLocaleUpperCase("pt-BR") + palavra.slice(1).toLocaleLowerCase("pt-BR") : "";
}

// Grupo de novidades no WhatsApp: só quem NUNCA entrou ("nao") recebe o
// convite no final da mensagem de clientes inativos. Quem já está ("sim") ou
// quem saiu ("saiu") não recebe — quem saiu não é reconvidado.
export const LINK_GRUPO_WHATSAPP = "https://chat.whatsapp.com/Gc17Umb582s6YTzXoyWjKm?s=cl&p=a&mlu=4";

export const STATUS_GRUPO_WHATSAPP = [
  { value: "nao", label: "Não está no grupo" },
  { value: "convidado", label: "Convidado (aguardando entrar)" },
  { value: "sim", label: "Já está no grupo" },
  { value: "saiu", label: "Saiu do grupo" },
];

// Status do GRUPO de clientes (ou do cliente sozinho): basta um cadastro
// estar marcado como "sim" pra considerar que já está. Sem marcação = "nao"
// (todo mundo começa fora do grupo).
export function statusGrupoWhatsappDe(clientes) {
  const status = clientes.map((c) => c.grupoWhatsapp || "nao");
  if (status.includes("sim")) return "sim";
  if (status.includes("saiu")) return "saiu"; // quem saiu não é reconvidado
  if (status.includes("convidado")) return "convidado";
  return "nao";
}

// Mensagem só de convite ao grupo (fila de convites em Análises).
export function linkWhatsAppConvite(telefone, nomeCliente) {
  const { numero: normalizado } = normalizarTelefone(telefone);
  let digitos = String(normalizado || telefone || "").replace(/\D/g, "");
  if (digitos.length <= 11) digitos = "55" + digitos;
  const nome = primeiroNome(nomeCliente);
  const mensagem =
    `Olá${nome ? " " + nome : ""}, tudo bem?\n` +
    `Estamos com um grupo de novidades da EGI, com lançamentos e promoções em primeira mão. ` +
    `Quer fazer parte? 😁\n\n${LINK_GRUPO_WHATSAPP}`;
  return `https://wa.me/${digitos}?text=${encodeURIComponent(mensagem)}`;
}

export function linkWhatsAppInativo(telefone, nomeCliente, convidarParaGrupo = false) {
  const { numero: normalizado } = normalizarTelefone(telefone);
  let digitos = String(normalizado || telefone || "").replace(/\D/g, "");
  if (digitos.length <= 11) digitos = "55" + digitos; // adiciona DDI Brasil se faltar
  const mensagem =
    `Olá${primeiroNome(nomeCliente) ? " " + primeiroNome(nomeCliente) : ""}, tudo bem?\n` +
    `Percebi que faz um tempo que não compra com a gente, como foi a saída do último pedido? ` +
    `Posso estar enviando nosso novo catálogo com muitas novidades? 😁\n` +
    `Aguardo retorno` +
    (convidarParaGrupo
      ? `\n\nAproveito e deixo um convite a fazer parte do nosso grupo de novidades!\n\n${LINK_GRUPO_WHATSAPP}`
      : "");
  return `https://wa.me/${digitos}?text=${encodeURIComponent(mensagem)}`;
}

// --- Lógica de status "resumo do cliente" na aba Vales ---------------------
// percentual em aberto = saldo em aberto / valor total devido, em %.
// Negativo = cliente pagou a mais (crédito).
export function calcularPercentualAberto(saldo, totalDevido) {
  if (!totalDevido || totalDevido === 0) return 0;
  return (saldo / totalDevido) * 100;
}

// Tag exibida no resumo do cliente, considerando o percentual em aberto:
// - saldo negativo (pagou a mais) -> "A ver"
// - percentual <= 1% -> "Pago" (mas só sai da lista quando movido manualmente)
// - percentual <= 10% (inclui atrasado) -> continua "Em aberto"/"Atrasado", mas já
//   libera o botão de mover pra recebidos
export function tagResumoCliente(saldo, percentual, atrasado) {
  if (saldo < -0.01) return { texto: "A ver", classe: "badge-aver" };
  if (percentual <= 1.0001) return { texto: "Pago", classe: "badge-pago" };
  if (atrasado) return { texto: "Atrasado", classe: "badge-atraso" };
  return { texto: "Em aberto", classe: "badge-aberto" };
}

// Pode mover manualmente pra Recebidos quando o percentual em aberto (ignorando
// sinal, já que crédito também conta como "resolvido") for <= 10%.
export function podeMoverParaRecebidos(percentual) {
  return percentual <= 10.0001;
}

// --- Condições comerciais por grupo --------------------------------------
// Se um cadastro do grupo tem prazo (ou modelo de prazo) e/ou desconto padrão,
// os cadastros do mesmo grupo que estão SEM esse dado assumem o do grupo.
// Quem já tem o próprio valor preenchido mantém o seu. Cliente sem grupo
// fica como está.
function campoVazio(v) {
  return v === undefined || v === null || v === "";
}
export function condicoesDoGrupo(clientesDoGrupo) {
  const comPrazo = clientesDoGrupo.find((c) => !campoVazio(c.prazo) || c.prazoModelo);
  const comDesconto = clientesDoGrupo.find((c) => !campoVazio(c.descontoPadrao));
  return {
    prazo: comPrazo ? comPrazo.prazo : undefined,
    prazoModelo: comPrazo ? comPrazo.prazoModelo || "" : undefined,
    descontoPadrao: comDesconto ? comDesconto.descontoPadrao : undefined,
  };
}
export function aplicarCondicoesDoGrupo(cliente, condicoes) {
  if (!condicoes) return cliente;
  const out = { ...cliente };
  const semPrazo = campoVazio(cliente.prazo) && !cliente.prazoModelo;
  if (semPrazo && (condicoes.prazo !== undefined || condicoes.prazoModelo)) {
    out.prazo = condicoes.prazo;
    out.prazoModelo = condicoes.prazoModelo;
    out.prazoHerdadoDoGrupo = true;
  }
  if (campoVazio(cliente.descontoPadrao) && !campoVazio(condicoes.descontoPadrao)) {
    out.descontoPadrao = condicoes.descontoPadrao;
    out.descontoHerdadoDoGrupo = true;
  }
  return out;
}
export function herdarCondicoesDoGrupo(clientes) {
  const porGrupo = {};
  clientes.forEach((c) => {
    const g = (c.grupo || "").trim().toLowerCase();
    if (g) (porGrupo[g] = porGrupo[g] || []).push(c);
  });
  const condicoes = {};
  Object.entries(porGrupo).forEach(([g, lista]) => { condicoes[g] = condicoesDoGrupo(lista); });
  return clientes.map((c) => {
    const g = (c.grupo || "").trim().toLowerCase();
    return g ? aplicarCondicoesDoGrupo(c, condicoes[g]) : c;
  });
}

export const NOMES_MES = [
  "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho",
  "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro",
];
