export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/admin/')) return new Response('Not found', { status: 404 });
    if (url.pathname.startsWith('/api/')) return env.MENU_API.fetch(request);
    return env.ASSETS.fetch(request);
  }
};
