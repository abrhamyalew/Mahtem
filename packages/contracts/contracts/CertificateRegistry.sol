// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";

// Stores cryptographic fingerprints of issued certificates without personal data.
contract CertificateRegistry is AccessControl {
    bytes32 public constant ISSUER_ROLE = keccak256("ISSUER_ROLE");

    struct Credential {
        bytes32 dataHash;
        bytes32 pdfHash;
        address issuer;
        uint64 issuedAt;
        uint64 revokedAt;
        bool isRevoked;
    }

    mapping(bytes32 => Credential) private _credentials;

    error ZeroValue();
    error AlreadyIssued(bytes32 certId);
    error NotIssued(bytes32 certId);
    error AlreadyRevoked(bytes32 certId);

    event CertificateIssued(bytes32 indexed certId, address indexed issuer, uint64 issuedAt);
    event CertificateRevoked(
        bytes32 indexed certId,
        address indexed issuer,
        uint64 revokedAt,
        bytes32 reasonCode
    );

    constructor(address admin) {
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
    }

    function issueCertificate(bytes32 certId, bytes32 dataHash, bytes32 pdfHash)
        external
        onlyRole(ISSUER_ROLE)
    {
        if (certId == bytes32(0) || dataHash == bytes32(0) || pdfHash == bytes32(0)) {
            revert ZeroValue();
        }
        if (_credentials[certId].issuedAt != 0) {
            revert AlreadyIssued(certId);
        }
        uint64 ts = uint64(block.timestamp);
        _credentials[certId] = Credential(dataHash, pdfHash, msg.sender, ts, 0, false);
        emit CertificateIssued(certId, msg.sender, ts);
    }

    function revokeCertificate(bytes32 certId, bytes32 reasonCode) external onlyRole(ISSUER_ROLE) {
        Credential storage c = _credentials[certId];
        if (c.issuedAt == 0) {
            revert NotIssued(certId);
        }
        if (c.isRevoked) {
            revert AlreadyRevoked(certId);
        }
        c.isRevoked = true;
        c.revokedAt = uint64(block.timestamp);
        emit CertificateRevoked(certId, msg.sender, c.revokedAt, reasonCode);
    }

    function getCertificate(bytes32 certId) external view returns (Credential memory) {
        return _credentials[certId];
    }

    function exists(bytes32 certId) external view returns (bool) {
        return _credentials[certId].issuedAt != 0;
    }
}
