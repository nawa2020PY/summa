import { prisma } from "@/lib/db";

export const platformSettingsId = "general";
export const defaultPolicy = {
  minimumAuthLevel: 1,
  defaultAuthLevel: 1,
  availableAuthLevels: [1, 2, 3],
  paymentMethods: [] as string[],
};

export async function platformPolicy() {
  return (await prisma.platformSettings.findUnique({ where: { id: platformSettingsId } })) ?? defaultPolicy;
}

export function resolveAuthLevel(selected: number | null, settings: typeof defaultPolicy) {
  const desired = Math.max(selected ?? settings.defaultAuthLevel, settings.minimumAuthLevel);
  return [...settings.availableAuthLevels].sort().find((level) => level >= desired)
    ?? settings.defaultAuthLevel;
}

export async function requiredAuthLevel(selected: number | null) {
  return resolveAuthLevel(selected, await platformPolicy());
}
