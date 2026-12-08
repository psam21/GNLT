import { PrismaClient } from '@prisma/client';

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

// Create a mock Prisma client for build time when no database URL is available.
function createMockPrisma() {
  const mockModel = {
    findFirst: async () => null,
    findMany: async () => [],
    findUnique: async () => null,
    upsert: async () => ({}),
    create: async () => ({}),
    update: async () => ({}),
    count: async () => 0,
  };
  
  return {
    rawObservation: mockModel,
    fxObservation: mockModel,
    normalizedComponent: mockModel,
    globalLiquidityObservation: mockModel,
    ingestionRun: mockModel,
    sourceHealth: mockModel,
    $disconnect: async () => {},
  } as unknown as PrismaClient;
}

const databaseUrl =
  process.env.DATABASE_URL_POOLED ||
  process.env.DATABASE_URL ||
  process.env.PRISMA_DATABASE_URL;

export const prisma =
  globalForPrisma.prisma ??
  (databaseUrl
    ? new PrismaClient({
        datasources: { db: { url: databaseUrl } },
        log: process.env.NODE_ENV === 'development' ? ['query', 'error', 'warn'] : ['error'],
      })
    : createMockPrisma());

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = prisma;

export default prisma;