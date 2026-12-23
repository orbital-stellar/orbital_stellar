export type Config = {
  databaseUrl: string;
  secret: string;
  webhookUrl: string | undefined;
  failingUrl: string;
};

export function parseConfig(env: Record<string, string | undefined>): Config {
  const need = (name: string) => {
    const value = env[name];
    if (!value) throw new Error(`set ${name} (see .env.example)`);
    return value;
  };
  return {
    databaseUrl: need("DATABASE_URL"),
    secret: need("WEBHOOK_SECRET"),
    webhookUrl: env.WEBHOOK_URL || undefined,
    failingUrl: env.FAILING_URL || "https://httpbin.org/status/500",
  };
}
