/* =====================================================================
   DANTE — Service Worker (sw.js)
   Publicado na RAIZ do site, junto do index.html
   (https://institutodante.github.io/sw.js).

   Responsabilidade dele: o SELO no ícone do app instalado e as
   NOTIFICAÇÕES REAIS DO SISTEMA. Nos aparelhos Xiaomi/HyperOS e em
   boa parte dos Android, o lançador só desenha a bolinha com a
   contagem no ícone quando o app posta notificação real do sistema;
   chamar setAppBadge só da página não basta. Então:

   - a página (index.html) continua calculando o total unificado de
     não lidas e avisa o service worker a cada mudança:
       { type: "dante-badge", total: N }  grava o selo com o total
       { type: "dante-clear" }           zera o selo e fecha as
                                         notificações do DANTE da gaveta
       { type: "dante-close-all" }       a página abriu ou voltou
                                         à frente: fecha TODAS as
                                         notificações exibidas do
                                         DANTE, de qualquer etiqueta
                                         (Correção D, build .85),
                                         sem mexer no selo
       { type: "dante-notify", total, text, target }
                                         posta a notificação real do
                                         sistema (a página só pede
                                         quando o app NÃO está visível)
   - tocar na notificação abre o app já focado e avisa a página para
     abrir a conversa ou a central correspondente (dante-open);
   - o selo só sai quando a pessoa abre o app e LÊ por dentro: é a
     página que, ao zerar o total, manda o dante-clear.
   - SINCRONIA TOTAL (build .82): o contador deste service worker é
     ESPELHO do total unificado da página (assistente + rede do
     próprio dono + DMs + anúncios), nunca uma contagem paralela que
     sobreviva à leitura: total 0 por QUALQUER caminho (dante-clear,
     dante-badge zerado ou push com total 0) apaga o selo do ícone,
     zera o contador guardado e fecha as notificações da gaveta.
   - BUILD .83 (rodada das notificações):
     * ícones e selo das notificações apontam para "icon-192.png"
       na RAIZ do site (o arquivo que existe no site publicado);
     * o receptor de push é INFALÍVEL: push com qualquer texto
       exibível SEMPRE mostra a notificação, mesmo com count/total
       0; o caminho silencioso de "limpar o selo sem mostrar nada"
       só vale para push explicitamente de sincronia de selo e sem
       texto; qualquer erro inesperado termina numa notificação
       padrão (título DANTE, texto padrão);
     * pushsubscriptionchange: quando a assinatura de push morre
       ou roda, o service worker reinscreve com as opções da
       assinatura antiga, guarda a nova assinatura no Cache Storage
       (chave DANTE_PENDING_SUB_KEY) e avisa os clientes abertos com
       { type: "dante-subchanged" }; a página confirma a assinatura
       nova no servidor (o POST exige o token de login, que só a
       página tem). Se a reinscrição falhar aqui, nada quebra: a
       página refaz a assinatura pelo caminho normal;
     * clique: url completa igual à raiz do site ou vazia, sem
       destino interno, NÃO força o assistente — abre o app na tela
       inicial. Destino curto ("social"/"chat") segue roteando.
   ===================================================================== */

/* Ícone oficial na RAIZ do site publicado (build .83). Antes era
   "assets/icon-192.png", que no site publicado devolve 404. O
   caminho é resolvido contra o escopo do service worker (a raiz),
   então funciona igual no site publicado e na prévia do artefato. */
var DANTE_ICON = "icon-192.png";
try { DANTE_ICON = new URL("icon-192.png", self.registration.scope).href; } catch (e) {}

var DANTE_DEFAULT_TITLE = "DANTE";
var DANTE_DEFAULT_BODY = "Você tem avisos novos no DANTE.";

var PUSH_CACHE = "dante-push-v1";
var DANTE_PENDING_SUB_KEY = "https://dante.local/pending-subscription";

self.addEventListener("install", function (event) {
  self.skipWaiting();
});

self.addEventListener("activate", function (event) {
  event.waitUntil(self.clients.claim());
});

function danteSetBadge(total) {
  try {
    var n = Math.max(0, Math.floor(Number(total) || 0));
    if (n > 0) {
      if (typeof navigator !== "undefined" && navigator.setAppBadge) {
        var p = navigator.setAppBadge(n);
        if (p && p.catch) p.catch(function () {});
      }
    } else {
      if (typeof navigator !== "undefined" && navigator.clearAppBadge) {
        var q = navigator.clearAppBadge();
        if (q && q.catch) q.catch(function () {});
      } else if (typeof navigator !== "undefined" && navigator.setAppBadge) {
        var r = navigator.setAppBadge(0);
        if (r && r.catch) r.catch(function () {});
      }
    }
  } catch (e) {}
}

function danteCloseNotifications() {
  /* TODAS as notificações desta registração, sem filtro de
     etiqueta (Correção D, build .85): uma notificação postada por
     uma build antiga do service worker, com outra etiqueta ou sem
     etiqueta, também precisa fechar; com o filtro antigo ela
     ficava fixa na barra para sempre. */
  return self.registration.getNotifications().then(function (list) {
    list.forEach(function (n) { n.close(); });
  }).catch(function () {});
}

function danteShowDefaultNotification() {
  return self.registration.showNotification(DANTE_DEFAULT_TITLE, {
    body: DANTE_DEFAULT_BODY,
    icon: DANTE_ICON,
    badge: DANTE_ICON,
    tag: "dante-aviso",
    renotify: true,
    data: { target: "", url: "" }
  }).catch(function () {});
}

/* CONTADOR PRÓPRIO DO SELO (build .68): o push do servidor nem
   sempre traz o total de não lidas de quem recebe (quem dispara
   não conhece o total do outro aparelho). Sem total no push, era
   aqui que o número do ícone falhava: a notificação chegava e o
   selo não aparecia. Agora o service worker guarda o último total
   conhecido (no Cache Storage, que sobrevive ao worker dormir) e,
   a cada push sem total, soma um e grava o selo. A página, sempre
   que roda, manda o total verdadeiro recalculado (dante-badge) e
   corrige qualquer diferença; ao zerar, o dante-clear limpa tudo. */
var BADGE_CACHE = "dante-badge-v1";
var BADGE_KEY = "https://dante.local/badge-count";
function badgeStoredGet() {
  return caches.open(BADGE_CACHE).then(function (c) { return c.match(BADGE_KEY); })
    .then(function (r) { return r ? r.text() : "0"; })
    .then(function (t) { var n = parseInt(t, 10); return (isFinite(n) && n > 0) ? n : 0; })
    .catch(function () { return 0; });
}
function badgeStoredSet(n) {
  return caches.open(BADGE_CACHE).then(function (c) {
    return c.put(BADGE_KEY, new Response(String(Math.max(0, Math.floor(Number(n) || 0)))));
  }).catch(function () {});
}

self.addEventListener("message", function (event) {
  var d = (event && event.data) || {};
  if (d.type === "dante-badge") {
    danteSetBadge(d.total);
    var nBadge = Math.max(0, Math.floor(Number(d.total) || 0));
    event.waitUntil(badgeStoredSet(d.total).then(function () {
      /* TOTAL ZERO LIMPA TUDO (build .82): a página manda dante-clear
         ao zerar, mas se um dante-badge com total 0 chegar por
         qualquer caminho, o service worker trata como limpeza
         completa — zera o contador próprio, apaga o selo do ícone
         (clearAppBadge via danteSetBadge(0)) e FECHA a notificação
         da gaveta. A versão anterior republicava a notificação da
         gaveta com o texto "Você tem 0 avisos não lidos", e em
         aparelhos cujo lançador conta as notificações da gaveta
         (Xiaomi/HyperOS) era esse fantasma que mantinha o número
         no ícone mesmo depois de a pessoa ler tudo. */
      if (nBadge <= 0) return danteCloseNotifications();
      /* a notificação que já está na gaveta acompanha o total
         novo em silêncio (sem apitar de novo): leu uma parte, o
         texto dela já mostra só o que falta */
      return self.registration.getNotifications({ tag: "dante-aviso" });
    }).then(function (list) {
      if (!list || !list.length) return;
      var n = nBadge;
      return self.registration.showNotification("DANTE", {
        body: n === 1 ? "Você tem 1 aviso não lido no DANTE." : "Você tem " + n + " avisos não lidos no DANTE.",
        icon: DANTE_ICON,
        badge: DANTE_ICON,
        tag: "dante-aviso",
        silent: true,
        data: list[0].data || { target: "chat" }
      }).catch(function () {});
    }).catch(function () {}));
  } else if (d.type === "dante-clear") {
    danteSetBadge(0);
    event.waitUntil(badgeStoredSet(0).then(function () { return danteCloseNotifications(); }));
  } else if (d.type === "dante-close-all") {
    /* a página abriu ou voltou à frente (Correção D, build .85):
       fecha TODAS as notificações exibidas do DANTE, sem mexer no
       selo nem no contador guardado — quem zera o selo é a leitura
       dentro do app, pelo dante-clear do total unificado */
    event.waitUntil(danteCloseNotifications());
  } else if (d.type === "dante-notify") {
    danteSetBadge(d.total);
    event.waitUntil(badgeStoredSet(d.total));
    event.waitUntil(
      self.registration.showNotification("DANTE", {
        body: d.text || "Você tem avisos novos no DANTE.",
        icon: DANTE_ICON,
        badge: DANTE_ICON,
        tag: "dante-aviso",
        renotify: true,
        data: { target: d.target || "chat" }
      }).catch(function () {})
    );
  }
});

/* Destino do toque (build .83): separa o que é destino interno
   curto ("social", "chat"), o que é URL completa e o que é a raiz
   do site. URL completa igual à raiz, ou vazia, SEM destino
   interno, abre o app na tela inicial — nunca força o assistente
   (era o defeito: o payload padrão do Worker, sem url curta, caía
   com target "chat" forçado ao focar uma janela existente e um
   aviso da rede abria o assistente). */
function danteClickDest(ndata) {
  var target = (ndata && ndata.target) || "";
  var url = (ndata && ndata.url) || "";
  if (url && !/^https?:\/\//i.test(url) && url.charAt(0) !== "." && url.charAt(0) !== "/") {
    if (!target) target = url;
    url = "";
  }
  if (url) {
    var isRoot = false;
    try {
      var u = new URL(url);
      var scope = new URL(self.registration.scope);
      var up = u.pathname.replace(/\/+$/, "");
      var sp = scope.pathname.replace(/\/+$/, "");
      if (u.origin === scope.origin && (up === sp || up === "" )) isRoot = true;
    } catch (e) {}
    if (isRoot && !target) url = "";
  }
  return { target: target, url: url };
}

self.addEventListener("notificationclick", function (event) {
  var dest = danteClickDest((event.notification && event.notification.data) || {});
  var target = dest.target;
  var clickUrl = dest.url;
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (list) {
      for (var i = 0; i < list.length; i++) {
        var client = list[i];
        if ("focus" in client) {
          return client.focus().then(function (focused) {
            if (target) {
              try { (focused || client).postMessage({ type: "dante-open", target: target }); } catch (e) {}
            }
          });
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(clickUrl || "./");
    }).catch(function () {
      if (self.clients.openWindow) return self.clients.openWindow(clickUrl || "./");
    })
  );
});

/* ROTAÇÃO/EXPIRAÇÃO DA ASSINATURA (build .83): quando o navegador
   aposenta a assinatura de push, este evento é a única chance de
   reinscrever na hora. O service worker reinscreve com as opções
   da assinatura antiga, guarda a assinatura nova no Cache Storage
   e avisa os clientes abertos; a página lê a assinatura guardada
   e confirma no servidor com o token de login dela (o POST
   /push/subscribe exige idToken, que o service worker não tem).
   Se qualquer passo falhar aqui, nada quebra: a página refaz a
   assinatura pelo caminho normal no próximo boot/visibilidade. */
self.addEventListener("pushsubscriptionchange", function (event) {
  event.waitUntil((function () {
    var oldSub = null;
    try { oldSub = event.oldSubscription || null; } catch (e) {}
    var options = null;
    try { options = oldSub ? oldSub.options : null; } catch (e) {}
    var chain = options
      ? self.registration.pushManager.subscribe(options)
      : Promise.reject(new Error("sem opções da assinatura antiga"));
    return chain.then(function (newSub) {
      if (!newSub) return;
      var json = null;
      try { json = newSub.toJSON ? newSub.toJSON() : null; } catch (e) {}
      if (!json || !json.endpoint) return;
      return caches.open(PUSH_CACHE).then(function (c) {
        return c.put(DANTE_PENDING_SUB_KEY, new Response(JSON.stringify(json), {
          headers: { "Content-Type": "application/json" }
        }));
      });
    }).catch(function () {
      /* reinscrição falhou: a página refaz pelo caminho normal */
    }).then(function () {
      return self.clients.matchAll({ type: "window", includeUncontrolled: true });
    }).then(function (list) {
      (list || []).forEach(function (client) {
        try { client.postMessage({ type: "dante-subchanged" }); } catch (e) {}
      });
    }).catch(function () {});
  })());
});

/* Push real do servidor próprio (build .66, Rota B; receptor
   infalível na build .83): o Worker do DANTE envia o payload
   { title, body, url, count } e este receptor mostra a
   notificação com esse título e esse texto, grava o selo do
   ícone com o total recebido e guarda o destino (url) para o
   toque abrir o app no lugar certo. Um url curto sem cara de
   endereço (ex.: "social", "chat") é tratado como destino interno
   da página, no mesmo espírito do target do dante-notify.

   REGRAS DA BUILD .83:
   - push com QUALQUER texto exibível (title, body ou text) SEMPRE
     mostra a notificação, mesmo trazendo count/total 0;
   - o caminho de "limpar o selo sem mostrar nada" só vale para
     push EXPLICITAMENTE de sincronia de selo (type/kind
     "badge-sync" ou a marca badgeSync) e sem texto — ou para o
     push sem texto nenhum com total 0, que é a confirmação do
     servidor de que não há nada não lido;
   - payload vazio, ilegível ou sem data mostra a notificação
     padrão, como sempre;
   - qualquer erro inesperado no caminho termina na notificação
     padrão: push nunca some em silêncio. */
function danteHandlePush(event) {
  var payload = {};
  var rawText = "";
  try {
    if (event && event.data) {
      try { payload = event.data.json() || {}; }
      catch (e) {
        try { rawText = event.data.text() || ""; } catch (e2) { rawText = ""; }
        payload = rawText ? { body: rawText } : {};
      }
    }
  } catch (e) { payload = {}; }
  if (!payload || typeof payload !== "object") payload = {};

  var title = (typeof payload.title === "string" && payload.title) ? payload.title : "";
  var body = (typeof payload.body === "string" && payload.body) ? payload.body
    : (typeof payload.text === "string" && payload.text) ? payload.text : "";
  var hasText = !!(title || body);

  var total = (typeof payload.count === "number") ? payload.count
    : (typeof payload.total === "number") ? payload.total : undefined;
  var totalZero = (typeof total === "number" && total <= 0);

  var badgeSync = payload.badgeSync === true
    || payload.type === "badge-sync" || payload.kind === "badge-sync"
    || payload.type === "badge_sync" || payload.kind === "badge_sync";

  var jobs = [];
  if (typeof total === "number") {
    danteSetBadge(total);
    jobs.push(badgeStoredSet(total));
    if (totalZero) jobs.push(danteCloseNotifications());
  } else if (!badgeSync) {
    /* push sem total: o selo sobe um a partir do último total
       conhecido, para o número do ícone aparecer sempre */
    jobs.push(badgeStoredGet().then(function (prev) {
      var n = prev + 1;
      danteSetBadge(n);
      return badgeStoredSet(n);
    }));
  }

  /* sincronia de selo sem texto: limpa/atualiza o selo e NÃO
     mostra nada — é o único caminho silencioso */
  if (badgeSync && !hasText) {
    return Promise.all(jobs).then(function () {});
  }
  /* servidor confirmando zero, sem texto nenhum: limpa em
     silêncio, sem postar a notificação genérica (build .82) */
  if (totalZero && !hasText) {
    return Promise.all(jobs).then(function () {});
  }

  var target = payload.target || "";
  var url = payload.url || "";
  if (url && !/^https?:\/\//i.test(url) && url.charAt(0) !== "." && url.charAt(0) !== "/") {
    if (!target) target = url;
    url = "";
  }
  jobs.push(
    self.registration.showNotification(title || DANTE_DEFAULT_TITLE, {
      body: body || DANTE_DEFAULT_BODY,
      icon: DANTE_ICON,
      badge: DANTE_ICON,
      tag: "dante-aviso",
      renotify: true,
      data: { target: target || "", url: url || "" }
    }).catch(function () { return danteShowDefaultNotification(); })
  );
  return Promise.all(jobs).then(function () {});
}

self.addEventListener("push", function (event) {
  event.waitUntil(
    Promise.resolve()
      .then(function () { return danteHandlePush(event); })
      .catch(function () { return danteShowDefaultNotification(); })
  );
});
