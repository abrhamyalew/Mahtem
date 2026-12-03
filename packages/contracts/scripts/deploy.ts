import * as fs from 'node:fs';
import * as path from 'node:path';
import { ethers, network } from 'hardhat';

async function main() {
  const [deployer] = await ethers.getSigners();
  const issuerAddress = process.env.ISSUER_ADDRESS || deployer.address;

  const factory = await ethers.getContractFactory('CertificateRegistry');
  const contract = await factory.deploy(deployer.address);
  await contract.waitForDeployment();

  const deployTx = contract.deploymentTransaction();
  const receipt = deployTx ? await deployTx.wait() : null;
  const contractAddress = await contract.getAddress();

  const issuerRole = await contract.ISSUER_ROLE();
  const grantTx = await contract.grantRole(issuerRole, issuerAddress);
  await grantTx.wait();

  const net = await ethers.provider.getNetwork();
  const record = {
    network: network.name,
    chainId: Number(net.chainId),
    contractAddress,
    deployer: deployer.address,
    issuer: issuerAddress,
    txHash: deployTx?.hash ?? null,
    blockNumber: receipt?.blockNumber ?? null,
    deployedAt: new Date().toISOString(),
  };

  const outDir = path.resolve(__dirname, '../deployments');
  fs.mkdirSync(outDir, { recursive: true });
  const outFile = path.join(outDir, `${network.name}.json`);
  fs.writeFileSync(outFile, JSON.stringify(record, null, 2) + '\n', 'utf8');

  console.log(`Deployed CertificateRegistry to ${contractAddress} on ${network.name} (chainId ${record.chainId})`);
  console.log(`Granted ISSUER_ROLE to ${issuerAddress}`);
  console.log(`Saved deployment metadata to ${outFile}`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
