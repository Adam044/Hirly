(() => {
  function start() {
    if (localStorage.getItem('hirly_cookies_accepted') !== 'true' || window.gtag) return;
    const id = 'G-NHWNSKWN0N';
    window.dataLayer ||= [];
    window.gtag = function () { window.dataLayer.push(arguments); };
    window.gtag('js',new Date());
    window.gtag('config',id,{page_location:location.origin + location.pathname});
    const script = document.createElement('script');
    script.async = true;
    script.src = 'https://www.googletagmanager.com/gtag/js?id=' + id;
    document.head.append(script);
  }
  window.addEventListener('hirly:analytics-consent',start);
  start();
})();
