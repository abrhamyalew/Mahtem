import { expect } from 'chai';
import { ethers } from 'hardhat';
import { CertificateRegistry } from '../typechain-types';

describe('CertificateRegistry', () => {
  const certId = ethers.keccak256(ethers.toUtf8Bytes('7K4M9QXD2C'));
  const certId2 = ethers.keccak256(ethers.toUtf8Bytes('3H8R2ZVP5B'));
  const dataHash = ethers.sha256(ethers.toUtf8Bytes('data-v1'));
  const pdfHash = ethers.sha256(ethers.toUtf8Bytes('pdf-v1'));
  const reasonDataError = ethers.encodeBytes32String('DATA_ERROR');

  async function deployFixture() {
    const [admin, issuerA, issuerB, outsider] = await ethers.getSigners();
    const Factory = await ethers.getContractFactory('CertificateRegistry');
    const registry = (await Factory.deploy(admin.address)) as unknown as CertificateRegistry;
    await registry.waitForDeployment();
    const role = await registry.ISSUER_ROLE();
    await registry.connect(admin).grantRole(role, issuerA.address);
    await registry.connect(admin).grantRole(role, issuerB.address);
    return { registry, admin, issuerA, issuerB, outsider, role };
  }

  it('C1 issue the same certId twice reverts AlreadyIssued', async () => {
    const { registry, issuerA } = await deployFixture();
    await registry.connect(issuerA).issueCertificate(certId, dataHash, pdfHash);
    await expect(registry.connect(issuerA).issueCertificate(certId, dataHash, pdfHash))
      .to.be.revertedWithCustomError(registry, 'AlreadyIssued')
      .withArgs(certId);
  });

  it('C2 zero certId reverts ZeroValue', async () => {
    const { registry, issuerA } = await deployFixture();
    await expect(
      registry.connect(issuerA).issueCertificate(ethers.ZeroHash, dataHash, pdfHash),
    ).to.be.revertedWithCustomError(registry, 'ZeroValue');
  });

  it('C3 zero dataHash reverts ZeroValue', async () => {
    const { registry, issuerA } = await deployFixture();
    await expect(
      registry.connect(issuerA).issueCertificate(certId, ethers.ZeroHash, pdfHash),
    ).to.be.revertedWithCustomError(registry, 'ZeroValue');
  });

  it('C4 zero pdfHash reverts ZeroValue', async () => {
    const { registry, issuerA } = await deployFixture();
    await expect(
      registry.connect(issuerA).issueCertificate(certId, dataHash, ethers.ZeroHash),
    ).to.be.revertedWithCustomError(registry, 'ZeroValue');
  });

  it('C5 non-issuer calls issueCertificate reverts with AccessControlUnauthorizedAccount', async () => {
    const { registry, outsider, role } = await deployFixture();
    await expect(registry.connect(outsider).issueCertificate(certId, dataHash, pdfHash))
      .to.be.revertedWithCustomError(registry, 'AccessControlUnauthorizedAccount')
      .withArgs(outsider.address, role);
  });

  it('C6 non-issuer calls revokeCertificate reverts with AccessControlUnauthorizedAccount', async () => {
    const { registry, issuerA, outsider, role } = await deployFixture();
    await registry.connect(issuerA).issueCertificate(certId, dataHash, pdfHash);
    await expect(registry.connect(outsider).revokeCertificate(certId, reasonDataError))
      .to.be.revertedWithCustomError(registry, 'AccessControlUnauthorizedAccount')
      .withArgs(outsider.address, role);
  });

  it('C7 revoke an unknown certId reverts NotIssued', async () => {
    const { registry, issuerA } = await deployFixture();
    await expect(registry.connect(issuerA).revokeCertificate(certId, reasonDataError))
      .to.be.revertedWithCustomError(registry, 'NotIssued')
      .withArgs(certId);
  });

  it('C8 revoke twice reverts AlreadyRevoked', async () => {
    const { registry, issuerA } = await deployFixture();
    await registry.connect(issuerA).issueCertificate(certId, dataHash, pdfHash);
    await registry.connect(issuerA).revokeCertificate(certId, reasonDataError);
    await expect(registry.connect(issuerA).revokeCertificate(certId, reasonDataError))
      .to.be.revertedWithCustomError(registry, 'AlreadyRevoked')
      .withArgs(certId);
  });

  it('C9 issue again after revoke with same certId reverts AlreadyIssued', async () => {
    const { registry, issuerA } = await deployFixture();
    await registry.connect(issuerA).issueCertificate(certId, dataHash, pdfHash);
    await registry.connect(issuerA).revokeCertificate(certId, reasonDataError);
    await expect(registry.connect(issuerA).issueCertificate(certId, dataHash, pdfHash))
      .to.be.revertedWithCustomError(registry, 'AlreadyIssued')
      .withArgs(certId);
  });

  it('C10 getCertificate for unknown id returns zero struct and exists is false', async () => {
    const { registry } = await deployFixture();
    expect(await registry.exists(certId)).to.equal(false);
    const cred = await registry.getCertificate(certId);
    expect(cred.dataHash).to.equal(ethers.ZeroHash);
    expect(cred.pdfHash).to.equal(ethers.ZeroHash);
    expect(cred.issuer).to.equal(ethers.ZeroAddress);
    expect(cred.issuedAt).to.equal(0n);
    expect(cred.revokedAt).to.equal(0n);
    expect(cred.isRevoked).to.equal(false);
  });

  it('C11 events emit indexed fields, block timestamp, and echoed reasonCode', async () => {
    const { registry, issuerA } = await deployFixture();
    const issueTx = await registry.connect(issuerA).issueCertificate(certId, dataHash, pdfHash);
    const issueReceipt = await issueTx.wait();
    const issueBlock = await ethers.provider.getBlock(issueReceipt!.blockNumber);

    await expect(issueTx)
      .to.emit(registry, 'CertificateIssued')
      .withArgs(certId, issuerA.address, BigInt(issueBlock!.timestamp));

    const revokeTx = await registry.connect(issuerA).revokeCertificate(certId, reasonDataError);
    const revokeReceipt = await revokeTx.wait();
    const revokeBlock = await ethers.provider.getBlock(revokeReceipt!.blockNumber);

    await expect(revokeTx)
      .to.emit(registry, 'CertificateRevoked')
      .withArgs(certId, issuerA.address, BigInt(revokeBlock!.timestamp), reasonDataError);
  });

  it('C12 removed issuer cannot write while prior certs stay readable and revocable', async () => {
    const { registry, admin, issuerA, issuerB, role } = await deployFixture();
    await registry.connect(issuerA).issueCertificate(certId, dataHash, pdfHash);
    await registry.connect(admin).revokeRole(role, issuerA.address);

    await expect(registry.connect(issuerA).issueCertificate(certId2, dataHash, pdfHash))
      .to.be.revertedWithCustomError(registry, 'AccessControlUnauthorizedAccount')
      .withArgs(issuerA.address, role);

    expect(await registry.exists(certId)).to.equal(true);
    await registry.connect(issuerB).revokeCertificate(certId, reasonDataError);
    const cred = await registry.getCertificate(certId);
    expect(cred.isRevoked).to.equal(true);
  });

  it('C13 sending plain ETH to contract reverts', async () => {
    const { registry, outsider } = await deployFixture();
    await expect(
      outsider.sendTransaction({
        to: await registry.getAddress(),
        value: ethers.parseEther('0.01'),
      }),
    ).to.be.reverted;
  });

  it('C14 stored values after issue equal inputs, issuer is msg.sender, isRevoked is false', async () => {
    const { registry, issuerA } = await deployFixture();
    await registry.connect(issuerA).issueCertificate(certId, dataHash, pdfHash);
    expect(await registry.exists(certId)).to.equal(true);
    const cred = await registry.getCertificate(certId);
    expect(cred.dataHash).to.equal(dataHash);
    expect(cred.pdfHash).to.equal(pdfHash);
    expect(cred.issuer).to.equal(issuerA.address);
    expect(cred.issuedAt).to.be.greaterThan(0n);
    expect(cred.revokedAt).to.equal(0n);
    expect(cred.isRevoked).to.equal(false);
  });

  it('C15 issuer B revokes issuer A certificate succeeds', async () => {
    const { registry, issuerA, issuerB } = await deployFixture();
    await registry.connect(issuerA).issueCertificate(certId, dataHash, pdfHash);
    await registry.connect(issuerB).revokeCertificate(certId, reasonDataError);
    const cred = await registry.getCertificate(certId);
    expect(cred.isRevoked).to.equal(true);
    expect(cred.revokedAt).to.be.greaterThan(0n);
  });
});
