import { z } from "zod";

const ConfigSchema = z.object({
  // Microsoft Graph / MSAL
  AZURE_CLIENT_ID: z.string().min(1),
  AZURE_TENANT_ID: z.string().min(1).default("common"),

  // Anthropic
  ANTHROPIC_API_KEY: z.string().min(1),

  // SMTP
  SMTP_HOST: z.string().min(1),
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  SMTP_USER: z.string().min(1),
  SMTP_PASS: z.string().min(1),
  EMAIL_TO: z.string().email(),

  // Scheduling
  BRIEFING_TIME: z
    .string()
    .regex(/^\d{2}:\d{2}$/, "BRIEFING_TIME must be HH:MM")
    .default("07:00"),
  BRIEFING_TIMEZONE: z
    .string()
    .min(1)
    .default("America/Los_Angeles")
    .refine(
      (tz) => {
        try {
          Intl.DateTimeFormat(undefined, { timeZone: tz });
          return true;
        } catch {
          return false;
        }
      },
      { message: "BRIEFING_TIMEZONE must be a valid IANA timezone (e.g. America/Los_Angeles)" }
    ),

  // Enrichment (optional)
  GOOGLE_MAPS_API_KEY: z.string().optional(),
  INTERNAL_DOMAIN: z.string().optional(),
});

export type Config = z.infer<typeof ConfigSchema>;

function loadConfig(): Config {
  const result = ConfigSchema.safeParse(process.env);
  if (!result.success) {
    const missing = result.error.issues
      .map((i) => `  ${i.path.join(".")}: ${i.message}`)
      .join("\n");
    throw new Error(`Invalid configuration:\n${missing}`);
  }
  return result.data;
}

export const config = loadConfig();

/**
 * Parse BRIEFING_TIME (HH:MM) into { hour, minute } for croner.
 * e.g. "07:00" => { hour: 7, minute: 0 }
 */
export function parseBriefingTime(time: string): { hour: number; minute: number } {
  const parts = time.split(":");
  return { hour: Number(parts[0]), minute: Number(parts[1]) };
}
