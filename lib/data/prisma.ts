import { PrismaClient } from '@prisma/client';

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

// Create a mock Prisma client for build time when DATABASE_URL is not available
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

export const prisma =
  globalForPrisma.prisma ??
  (process.env.DATABASE_URL
    ? new PrismaClient({
        log: process.env.NODE_ENV === 'development' ? ['query', 'error', 'warn'] : ['error'],
      })
    : createMockPrisma());

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = prisma;

export default prisma;