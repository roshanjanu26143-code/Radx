// A small local stand-in for Cloudflare R2. It keeps what is sent and refuses a request without a valid AWS signature. NOT for production.
import { AwsClient } from "npm:aws4fetch@1.0.20";
const [port, dir, id, secret] = Deno.args, aws = new AwsClient({ accessKeyId: id, secretAccessKey: secret, service: "s3", region: "auto" });
Deno.serve({ port: Number(port), hostname: "127.0.0.1" }, async (req) => {
  const given = req.headers.get("authorization") ?? "", names = /SignedHeaders=([^,]+)/.exec(given)?.[1].split(";").filter((h) => h !== "host") ?? [];
  const again = await aws.sign(req.url, { method: req.method, headers: Object.fromEntries(names.map((h) => [h, req.headers.get(h) ?? ""])), aws: { datetime: req.headers.get("x-amz-date") ?? undefined, allHeaders: true } });
  if (!given || again.headers.get("authorization") !== given) return new Response("SignatureDoesNotMatch", { status: 403 });
  const file = `${dir}/${new URL(req.url).pathname.slice(1).replaceAll("/", "_")}`;
  if (req.method === "PUT") { await Deno.writeFile(file, new Uint8Array(await req.arrayBuffer())); return new Response(null); }
  const body = await Deno.readFile(file).catch(() => null); return body ? new Response(body) : new Response("NoSuchKey", { status: 404 });
});
