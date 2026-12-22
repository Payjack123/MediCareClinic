import nextEnv from '@next/env';
import prismaPackage from '../lib/generated/prisma/index.js';

nextEnv.loadEnvConfig(process.cwd());
const { PrismaClient } = prismaPackage;
const prisma = new PrismaClient();

async function getColumn() {
  return prisma.$queryRaw`
    SELECT DATA_TYPE, CHARACTER_MAXIMUM_LENGTH, IS_NULLABLE
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'PatientProfile'
      AND COLUMN_NAME = 'insuranceGroup'
  `;
}

try {
  const before = await getColumn();
  if (!before.length) {
    await prisma.$executeRawUnsafe('ALTER TABLE `PatientProfile` ADD COLUMN `insuranceGroup` VARCHAR(50) NULL');
  }
  const [column] = await getColumn();
  if (column?.DATA_TYPE !== 'varchar' || Number(column.CHARACTER_MAXIMUM_LENGTH) < 50 || column.IS_NULLABLE !== 'YES') {
    throw new Error('The insuranceGroup column does not match the expected nullable VARCHAR(50).');
  }
  console.log(JSON.stringify({ insuranceGroupColumn: before.length ? 'already present' : 'added', nullable: true }));
} catch (error) {
  console.error('Insurance group schema update failed', error.code || error.name);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
