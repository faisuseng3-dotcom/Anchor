// Vercel Routing Middleware: qbar.se visar hemsidan (start.html), qbar-app.vercel.app visar appen som förut.
// Behövs eftersom Vercel serverar index.html för / före alla rewrites i vercel.json.
export const config = { matcher: '/' };

export default function middleware(request) {
  const host = new URL(request.url).hostname;
  if (host !== 'qbar.se' && host !== 'www.qbar.se') return;
  return new Response(null, { headers: { 'x-middleware-rewrite': new URL('/start.html', request.url).href } });
}
