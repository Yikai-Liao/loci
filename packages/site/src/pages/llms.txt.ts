import type { APIRoute } from "astro";
import { getLlmsTxt } from "virtual:loci";

export const GET: APIRoute = () => {
  return new Response(getLlmsTxt(), {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
};
