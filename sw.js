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

self.addEventListener("message", function (event) {
  var d = (event && event.data) || {};
  if (d.type === "dante-badge") {
    danteSetBadge(d.total);
  } else if (d.type === "dante-clear") {
    danteSetBadge(0);
    event.waitUntil(danteCloseNotifications());
  } else if (d.type === "dante-notify") {
    danteSetBadge(d.total);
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
  if (typeof total === "number") danteSetBadge(total);
  var target = payload.target || "";
  var url = payload.url || "";
  if (url && !/^https?:\/\//i.test(url) && url.charAt(0) !== "." && url.charAt(0) !== "/") {
    if (!target) target = url;
    url = "";
  }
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
