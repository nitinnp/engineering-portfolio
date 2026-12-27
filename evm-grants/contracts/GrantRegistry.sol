// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

/// @notice A single publisher issues expiring permissions for off-chain resources.
/// @dev Identifiers and viewer addresses are public. No file data belongs here.
contract GrantRegistry {
    error IssuerOnly();
    error InvalidContentId();
    error InvalidViewer();
    error InvalidExpiry();
    error NoGrant();

    event AccessGranted(string contentId, address indexed viewer, uint64 expiresAt);
    event AccessRevoked(string contentId, address indexed viewer);

    address public immutable issuer;
    mapping(string => mapping(address => uint64)) public expiresAt;

    constructor() {
        issuer = msg.sender;
    }

    modifier onlyIssuer() {
        if (msg.sender != issuer) revert IssuerOnly();
        _;
    }

    /// @notice Replaces the expiry for this pair. Expiry uses Unix seconds.
    function grant(string calldata contentId, address viewer, uint64 until) external onlyIssuer {
        validateSubject(contentId, viewer);
        if (until <= block.timestamp) revert InvalidExpiry();
        expiresAt[contentId][viewer] = until;
        emit AccessGranted(contentId, viewer, until);
    }

    /// @notice Also clears expired entries. No event is emitted for a missing grant.
    function revoke(string calldata contentId, address viewer) external onlyIssuer {
        validateSubject(contentId, viewer);
        if (expiresAt[contentId][viewer] == 0) revert NoGrant();
        delete expiresAt[contentId][viewer];
        emit AccessRevoked(contentId, viewer);
    }

    function hasAccess(string calldata contentId, address viewer) external view returns (bool) {
        return expiresAt[contentId][viewer] > block.timestamp;
    }

    /// @notice Read both values from the same block for an off-chain preview.
    function checkGrant(string calldata contentId, address viewer)
        external view returns (bool active, uint64 deadline)
    {
        deadline = expiresAt[contentId][viewer];
        active = deadline > block.timestamp;
    }

    // Match the document catalog's public slug format [a-z][a-z0-9-]{0,47}.
    function validateSubject(string calldata contentId, address viewer) private pure {
        if (viewer == address(0)) revert InvalidViewer();
        bytes calldata id = bytes(contentId);
        if (id.length == 0 || id.length > 48) revert InvalidContentId();
        for (uint256 i; i < id.length; ++i) {
            bytes1 c = id[i];
            if (c >= 0x61 && c <= 0x7a) continue;
            if (i > 0 && (c == 0x2d || (c >= 0x30 && c <= 0x39))) continue;
            revert InvalidContentId();
        }
    }
}
