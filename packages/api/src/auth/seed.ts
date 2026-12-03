import * as bcrypt from 'bcryptjs';
import { PrismaClient, Role } from '@prisma/client';
import { AppConfig, loadConfig } from '../config/config';

export async function seedRegistrar(prisma: PrismaClient, config: AppConfig) {
  const email = config.seedRegistrarEmail.toLowerCase();
  const passwordHash = await bcrypt.hash(config.seedRegistrarPassword, 10);
  return prisma.user.upsert({
    where: { email },
    update: { passwordHash, isActive: true, role: Role.REGISTRAR },
    create: { email, passwordHash, role: Role.REGISTRAR, isActive: true },
  });
}

if (require.main === module) {
  const config = loadConfig();
  const prisma = new PrismaClient();
  seedRegistrar(prisma, config)
    .then((user) => {
      console.log(`Seeded registrar user: ${user.email}`);
    })
    .catch((err) => {
      console.error(err);
      process.exitCode = 1;
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}
