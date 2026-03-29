import {
  PublicClientApplication,
  type AccountInfo,
  type TokenCacheContext,
  InteractionRequiredAuthError,
} from "@azure/msal-node";
import { existsSync, readFileSync, writeFileSync } from "fs";
import { homedir } from "os";
import { join } from "path";
import { config } from "../config";

const TOKEN_CACHE_PATH = join(homedir(), ".briefing-token.json");

const SCOPES = ["Calendars.Read", "User.Read"];

function buildApp(): PublicClientApplication {
  return new PublicClientApplication({
    auth: {
      clientId: config.AZURE_CLIENT_ID,
      authority: `https://login.microsoftonline.com/${config.AZURE_TENANT_ID}`,
    },
    cache: {
      cachePlugin: {
        beforeCacheAccess: async (ctx: TokenCacheContext) => {
          if (existsSync(TOKEN_CACHE_PATH)) {
            ctx.tokenCache.deserialize(readFileSync(TOKEN_CACHE_PATH, "utf-8"));
          }
        },
        afterCacheAccess: async (ctx: TokenCacheContext) => {
          if (ctx.cacheHasChanged) {
            writeFileSync(TOKEN_CACHE_PATH, ctx.tokenCache.serialize(), {
              mode: 0o600, // owner read/write only — token is sensitive
            });
          }
        },
      },
    },
    // Suppress MSAL's own console output
    system: {
      loggerOptions: {
        loggerCallback: () => {},
        piiLoggingEnabled: false,
      },
    },
  });
}

/**
 * Acquire an access token silently (from cache) if possible.
 * Falls back to device code flow if no cached account exists or the
 * token cannot be refreshed.
 *
 * In scheduled/cron mode, silent acquisition is expected. If it fails,
 * the token has truly expired and the user must re-run `bun run auth`.
 * Set `interactiveAllowed = false` to enforce this (used by the scheduler).
 */
export async function getAccessToken(
  interactiveAllowed = true
): Promise<string> {
  const app = buildApp();

  // Try silent first
  const accounts = await app.getTokenCache().getAllAccounts();
  if (accounts.length > 0) {
    try {
      const result = await app.acquireTokenSilent({
        scopes: SCOPES,
        account: accounts[0] as AccountInfo,
      });
      if (result?.accessToken) {
        return result.accessToken;
      }
    } catch (err) {
      if (!(err instanceof InteractionRequiredAuthError)) {
        // Unexpected error — surface it
        throw err;
      }
      // InteractionRequired = token expired, needs device flow below
    }
  }

  if (!interactiveAllowed) {
    throw new AuthExpiredError(
      "Token expired or missing. Run `bun run auth` to re-authenticate."
    );
  }

  // Device code flow
  const result = await app.acquireTokenByDeviceCode({
    scopes: SCOPES,
    deviceCodeCallback: (response) => {
      console.log("\n" + response.message + "\n");
    },
  });

  if (!result?.accessToken) {
    throw new Error("Device code flow completed but returned no token.");
  }

  return result.accessToken;
}

/**
 * Thrown when a token cannot be refreshed silently and interactive auth
 * is not allowed (e.g. scheduled run). Caught by the entry point to
 * trigger the auth-failure notification email.
 */
export class AuthExpiredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AuthExpiredError";
  }
}

/**
 * Entry point for `bun run auth` — acquires a token interactively via
 * device code and caches it. Run this once before the first scheduled run.
 */
if (import.meta.main) {
  console.log("Starting interactive authentication...");
  const token = await getAccessToken(true);
  // Quick smoke test — fetch the signed-in user's display name
  const res = await fetch("https://graph.microsoft.com/v1.0/me", {
    headers: { Authorization: `Bearer ${token}` },
  });
  const me = (await res.json()) as { displayName?: string; userPrincipalName?: string };
  console.log(`\nAuthenticated as: ${me.displayName ?? me.userPrincipalName}`);
  console.log(`Token cached at: ${TOKEN_CACHE_PATH}`);
  console.log("\nYou're ready. Run `bun run start` to generate a briefing.");
}
