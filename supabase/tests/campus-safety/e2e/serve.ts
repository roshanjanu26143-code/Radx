// Runs one edge function on a fixed port: deno run -A serve.ts <port> <function file>
const [port, file] = Deno.args;
const real = Deno.serve.bind(Deno);
// deno-lint-ignore no-explicit-any
(Deno as any).serve = (h: any) => real({ port: Number(port), hostname: "127.0.0.1" }, h);
await import(new URL(file, `file://${Deno.cwd()}/`).href);
