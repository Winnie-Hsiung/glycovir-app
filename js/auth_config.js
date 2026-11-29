/* GlycoVir — Access Control Configuration
 *
 * IMPORTANT: Replace the default credentials below before publishing to GitHub!
 * Run `python3 tools/generate_credentials.py` to generate new salted SHA-256 hashes
 * so plaintext passwords and tokens are NEVER committed to your repository.
 *
 * Default starter credentials (for initial testing only):
 *   Username + Password :  glycovir  /  glycovir-2026
 *   Access Token        :  GV-LAB-2026-TOKEN
 */
(function (global) {
  "use strict";

  global.GlycoVirAuthConfig = {
    // Direct public access enabled by default (no login or access token required)
    enabled: false,

    // Session lifetime (hours) when "Keep me signed in" is checked
    sessionHours: 24,

    // Maximum failed attempts before a short cooldown
    maxFailedAttempts: 5,
    cooldownSeconds: 20,

    // Authorized Username + Password accounts
    // Hash formula: SHA-256(salt + ":" + password)
    accounts: [
      {
        username: "glycovir",
        role: "Researcher",
        salt: "gv_u1_9f4a2c",
        hash: "ad2de8df58ca10b6f3fd033a1ccd3c7fd0455342657e20a7c8223a278d0f96fd",
        // Optional expiration date in YYYY-MM-DD format (or null for no expiry)
        expiresAt: null,
      },
    ],

    // Authorized Access Tokens (password-less single token login)
    // Hash formula: SHA-256(salt + ":" + token)
    tokens: [
      {
        label: "Lab Access Token",
        role: "Guest Researcher",
        salt: "gv_t1_7e3b8d",
        hash: "8d74f1dfffdb61ffd9fa91f8f7a843ee727eef8c9350d8072b6b86fc23c2c2ba",
        expiresAt: null,
      },
    ],
  };
})(window);
