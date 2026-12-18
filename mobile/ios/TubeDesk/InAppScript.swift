/// A small script the app adds to every TubeDesk page it shows.
///
/// - "Print or save as PDF" (the media kit) opens the iPhone's share sheet with a PDF instead of doing nothing.
/// - "App settings" (notifications, Face ID lock) is added to the web app's own menus.
/// - Plans, billing and the founding-price offer are left out: the app sells nothing.
enum InAppScript {
    static let handlerName = "tubedesk"

    static let source = """
    (() => {
      if (window.__tubedeskApp) return;
      window.__tubedeskApp = true;
      document.documentElement.classList.add('in-ios-app');

      const style = document.createElement('style');
      style.textContent = 'a[href="#/plan"], #plan, .card.founding { display: none !important; }';
      document.head.appendChild(style);
      const away = () => { if (location.hash.startsWith('#/plan')) location.replace('#/account'); };
      window.addEventListener('hashchange', away);
      away();

      window.print = () => window.webkit.messageHandlers.\(handlerName).postMessage({ type: 'print', title: document.title });

      const add = anchor => {
        if (!anchor || anchor.parentElement.querySelector('[data-app-settings]')) return;
        const link = document.createElement('a');
        link.href = '\(Config.nativeScheme)://settings';
        link.textContent = 'App settings';
        link.setAttribute('data-app-settings', '');
        anchor.before(link);
      };
      add(document.getElementById('signout'));
      add(document.querySelector('.side .signout'));
    })();
    """
}
