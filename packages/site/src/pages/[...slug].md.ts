import type { APIRoute } from "astro";
import { getGraph, renderAgentMdBySlug } from "virtual:loci";

export function getStaticPaths() {
  const graph = getGraph();
  return graph.docs.map((doc) => ({
    params: { slug: doc.slug },
  }));
}

export const GET: APIRoute = ({ params }) => {
  const slug = params.slug ?? "";
  const markdown = renderAgentMdBySlug(slug);
  if (markdown === null) {
    return new Response("Not Found", { status: 404 });
  }
  return new Response(markdown, {
    headers: { "Content-Type": "text/markdown; charset=utf-8" },
  });
};
