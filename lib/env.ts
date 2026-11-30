// Load environment variables from .env (if present)
import 'dotenv/config';

/**
 * Returns the value of a required environment variable.
 * Throws if the variable is missing or empty.
 * Strips surrounding quotes that may appear in .env files.
 */
export function getRequiredEnv(name: string): string {
  const raw = process.env[name];
  if (!raw || !raw.trim()) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  // Remove surrounding double quotes (common when values are quoted in .env)
  const cleaned = raw.replace(/^"+|"+$/g, "").trim();
  return cleaned;
}

/**
 * Returns the configured OpenRouter API key from `OPENROUTER_API_KEY`.
 * Throws if the variable is missing.
 */
export function getOpenRouterApiKey(): string {
  const key = process.env.OPENROUTER_API_KEY?.trim();
  if (!key) {
    throw new Error("Missing required environment variable: OPENROUTER_API_KEY");
  }
  return key;
}
