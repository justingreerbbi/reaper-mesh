// Lets the published web app open without internet. The desktop app already has its own files.
export function keepAppOffline() {
  const { hostname, protocol } = location;
  // The Android and Windows web views use names like tauri.localhost, which aren't the website.
  const website = protocol === 'https:' || hostname === 'localhost' || hostname === '127.0.0.1';
  if (!website || '__TAURI__' in window || !('serviceWorker' in navigator)) return;
  if (!document.querySelector('script[type="module"][src*="assets/"]')) return; // The dev server.
  const register = () => {
    // Without it the app works as before, but only with internet.
    navigator.serviceWorker.register('./service-worker.js', { scope: './' }).catch(() => {});
  };
  // After the page's own files, which matter more. They can already be in by now.
  if (document.readyState === 'complete') register();
  else addEventListener('load', register);
}
