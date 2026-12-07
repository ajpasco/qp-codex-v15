export function GET() {
  return Response.json(
    { sha: process.env.QUICK_POLL_BUILD_SHA },
    { headers: { "Cache-Control": "no-store" } },
  );
}
