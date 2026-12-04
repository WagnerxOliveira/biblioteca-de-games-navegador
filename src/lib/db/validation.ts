import { z } from "zod";

export const ConsoleIdSchema = z.enum([
  "nes",
  "snes",
  "gba",
  "ps1",
  "ps2",
  "n64",
  "megadrive",
  "gbc",
  "nds",
  "psp",
  "atari2600",
  "arcade",
]);

export const SaveUploadSchema = z.object({
  id: z.string().min(3).max(120),
  gameId: z.string().min(4).max(64),
  consoleId: ConsoleIdSchema,
  slotIndex: z.number().int().min(0).max(15),
  kind: z.enum(["state", "sram", "flash128k", "memcard"]),
  label: z.string().min(1).max(80),
  byteLength: z.number().int().min(1).max(32 * 1024 * 1024),
  checksumSha256: z.string().regex(/^[a-f0-9]{64}$/i),
  screenshotDataUrl: z
    .string()
    .max(512 * 1024)
    .nullable()
    .optional()
    .default(null),
  updatedAt: z.string().datetime(),
  payloadBase64: z.string().min(1).max(44 * 1024 * 1024),
});

export const ProfileSyncSchema = z.object({
  favorites: z.array(z.string().min(4).max(64)).max(500).default([]),
  history: z
    .array(
      z.object({
        gameId: z.string().min(4).max(64),
        slug: z.string().min(2).max(120).optional(),
        consoleId: ConsoleIdSchema,
        title: z.string().min(1).max(200),
        coverUrl: z.string().max(600),
        lastPlayedAt: z.string().datetime(),
        totalSecondsPlayed: z.number().int().min(0).max(10_000_000),
      })
    )
    .max(200)
    .default([]),
  controllerProfiles: z
    .array(
      z.object({
        id: z.string().min(2).max(80),
        name: z.string().min(1).max(80),
        consoleId: z.union([ConsoleIdSchema, z.literal("global")]),
        presetKind: z.enum(["standard", "guitar-hero", "custom"]),
        keyboardMap: z.record(z.string().max(40), z.string().max(40)),
        gamepadMap: z.record(z.string().max(40), z.number().int().min(0).max(32)),
        touchScale: z.number().min(0.6).max(1.6),
        touchOpacity: z.number().min(0.2).max(1),
        hapticsEnabled: z.boolean(),
        updatedAt: z.string().datetime(),
      })
    )
    .max(32)
    .default([]),
});

export type SaveUploadPayload = z.infer<typeof SaveUploadSchema>;
export type ProfileSyncPayload = z.infer<typeof ProfileSyncSchema>;
