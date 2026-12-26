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
   ===================================================================== */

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
  return self.registration.getNotifications({ tag: "dante-aviso" }).then(function (list) {
    list.forEach(function (n) { n.close(); });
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
        icon: "assets/icon-192.png",
        badge: "assets/icon-192.png",
        tag: "dante-aviso",
        silent: true,
        data: list[0].data || { target: "chat" }
      }).catch(function () {});
    }).catch(function () {}));
  } else if (d.type === "dante-clear") {
    danteSetBadge(0);
    event.waitUntil(badgeStoredSet(0).then(function () { return danteCloseNotifications(); }));
  } else if (d.type === "dante-notify") {
    danteSetBadge(d.total);
    event.waitUntil(badgeStoredSet(d.total));
    event.waitUntil(
      self.registration.showNotification("DANTE", {
        body: d.text || "Você tem avisos novos no DANTE.",
        icon: "assets/icon-192.png",
        badge: "assets/icon-192.png",
        tag: "dante-aviso",
        renotify: true,
        data: { target: d.target || "chat" }
      }).catch(function () {})
    );
  }
});

self.addEventListener("notificationclick", function (event) {
  var ndata = (event.notification && event.notification.data) || {};
  var target = ndata.target || "chat";
  var clickUrl = ndata.url || "";
  event.notification.close();
  if (clickUrl) {
    event.waitUntil(
      self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (list) {
        for (var i = 0; i < list.length; i++) {
          var client = list[i];
          if ("focus" in client) {
            return client.focus().then(function (focused) {
              try { (focused || client).postMessage({ type: "dante-open", target: target }); } catch (e) {}
            });
          }
        }
        if (self.clients.openWindow) return self.clients.openWindow(clickUrl);
      })
    );
    return;
  }
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (list) {
      for (var i = 0; i < list.length; i++) {
        var client = list[i];
        if ("focus" in client) {
          return client.focus().then(function (focused) {
            try { (focused || client).postMessage({ type: "dante-open", target: target }); } catch (e) {}
          });
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow("./");
    })
  );
});

/* Push real do servidor próprio (build .66, Rota B): o Worker do
   DANTE envia o payload { title, body, url, count } e este receptor
   mostra a notificação com esse título e esse texto, grava o selo
   do ícone com o total recebido e guarda o destino (url) para o
   toque abrir o app no lugar certo. Um url curto sem cara de
   endereço (ex.: "social", "chat") é tratado como destino interno
   da página, no mesmo espírito do target do dante-notify. */
self.addEventListener("push", function (event) {
  var payload = {};
  try { payload = event.data ? event.data.json() : {}; } catch (e) {
    try { payload = { body: event.data ? event.data.text() : "" }; } catch (e2) { payload = {}; }
  }
  var total = (typeof payload.count === "number") ? payload.count : payload.total;
  /* PUSH COM TOTAL ZERO (build .82): o servidor confirmando que
     não há nada não lido NÃO mostra notificação nenhuma: limpa o
     selo, zera o contador próprio e fecha o que estiver na gaveta.
     Antes, o push zerado ainda postava a notificação genérica e o
     lançador mantinha o número no ícone. */
  var totalZero = (typeof total === "number" && total <= 0);
  if (typeof total === "number") {
    danteSetBadge(total);
    event.waitUntil(badgeStoredSet(total).then(function () {
      if (totalZero) return danteCloseNotifications();
    }));
  } else {
    /* push sem total: o selo sobe um a partir do último total
       conhecido, para o número do ícone aparecer sempre */
    event.waitUntil(badgeStoredGet().then(function (prev) {
      var n = prev + 1;
      danteSetBadge(n);
      return badgeStoredSet(n);
    }));
  }
  var target = payload.target || "";
  var url = payload.url || "";
  if (url && !/^https?:\/\//i.test(url) && url.charAt(0) !== "." && url.charAt(0) !== "/") {
    if (!target) target = url;
    url = "";
  }
  if (totalZero) return;
  event.waitUntil(
    self.registration.showNotification(payload.title || "DANTE", {
      body: payload.body || payload.text || "Você tem avisos novos no DANTE.",
      icon: "assets/icon-192.png",
      badge: "assets/icon-192.png",
      tag: "dante-aviso",
      renotify: true,
      data: { target: target || "chat", url: url || "" }
    }).catch(function () {})
  );
});
