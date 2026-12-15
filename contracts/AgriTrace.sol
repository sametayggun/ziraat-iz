// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title AgriTrace
/// @notice Tarımsal lotların ekimden satışa kadar olan aşamalarını değiştirilemez biçimde saklar.
/// Sıra: Registered -> Planted -> Growing -> Harvested -> Stored -> InTransit -> AtMarket -> Sold.
/// Growing, Stored ve InTransit aynı aşamada birden fazla kez eklenebilir.
/// Hasat, ekimden sonra doğrudan da yazılabilir.
contract AgriTrace {
    enum Role { None, Farmer, Supplier, Market, Admin, Inspector }
    enum Stage { Registered, Planted, Growing, Harvested, Stored, InTransit, AtMarket, Sold, Inspected }

    struct Actor {
        Role role;
        string name;
        bool active;
    }

    struct Product {
        uint256 id;
        string name;
        string sku;
        string origin;
        string variety;
        address farmer;
        uint64 createdAt;
        Stage currentStage;
        bool exists;
    }

    struct TraceEvent {
        uint256 productId;
        Stage stage;
        address actor;
        string actorName;
        string location;
        string quantity;
        string details;
        bytes32 contentHash;
        uint64 timestamp;
    }

    address public owner;
    uint256 public nextProductId;
    mapping(address => Actor) public actors;
    mapping(uint256 => Product) public products;
    mapping(uint256 => address) public inspectorOf;
    mapping(uint256 => TraceEvent[]) private history;

    event ActorRegistered(address indexed account, uint8 role, string name);
    event ProductRegistered(uint256 indexed productId, address indexed farmer, string name, string sku);
    event InspectorAssigned(uint256 indexed productId, address indexed inspector);
    event StageRecorded(
        uint256 indexed productId,
        uint8 stage,
        address indexed actor,
        bytes32 contentHash,
        uint64 timestamp
    );

    modifier onlyOwner() {
        require(msg.sender == owner, "OWNER");
        _;
    }

    constructor() {
        owner = msg.sender;
        actors[msg.sender] = Actor({ role: Role.Admin, name: unicode"Ziraat Yönetim", active: true });
        emit ActorRegistered(msg.sender, uint8(Role.Admin), unicode"Ziraat Yönetim");
    }

    function registerActor(address account, Role role, string calldata name) external onlyOwner {
        require(account != address(0), "ACCOUNT");
        require(role != Role.None, "ROLE");
        require(bytes(name).length > 0 && bytes(name).length <= 200, "NAME");
        actors[account] = Actor({ role: role, name: name, active: true });
        emit ActorRegistered(account, uint8(role), name);
    }

    function registerProduct(
        string calldata name,
        string calldata sku,
        string calldata origin,
        string calldata variety,
        string calldata location,
        string calldata quantity,
        string calldata details
    ) external returns (uint256 id) {
        Actor memory actor = actors[msg.sender];
        require(actor.role == Role.Farmer, "FARMER_ONLY");
        require(actor.active, "INACTIVE");
        require(bytes(name).length > 0 && bytes(name).length <= 200, "NAME");
        require(bytes(sku).length > 0 && bytes(sku).length <= 64, "SKU");
        require(bytes(origin).length > 0 && bytes(origin).length <= 200, "ORIGIN");
        require(bytes(variety).length > 0 && bytes(variety).length <= 200, "VARIETY");

        id = ++nextProductId;
        products[id] = Product({
            id: id,
            name: name,
            sku: sku,
            origin: origin,
            variety: variety,
            farmer: msg.sender,
            createdAt: uint64(block.timestamp),
            currentStage: Stage.Registered,
            exists: true
        });
        _record(id, Stage.Registered, location, quantity, details);
        emit ProductRegistered(id, msg.sender, name, sku);
    }

    function recordStage(
        uint256 productId,
        Stage stage,
        string calldata location,
        string calldata quantity,
        string calldata details
    ) external {
        Product storage product = products[productId];
        require(product.exists, "UNKNOWN_PRODUCT");
        Actor memory actor = actors[msg.sender];
        require(actor.role != Role.None, "NOT_ACTOR");
        require(actor.active, "INACTIVE");
        require(_roleAllows(actor.role, stage), "ROLE_STAGE");
        require(_canAdvance(product.currentStage, stage), "STAGE_ORDER");
        product.currentStage = stage;
        _record(productId, stage, location, quantity, details);
    }

    function assignInspector(uint256 productId, address account) external onlyOwner {
        require(products[productId].exists, "UNKNOWN_PRODUCT");
        Actor memory actor = actors[account];
        require(actor.role == Role.Inspector && actor.active, "NOT_INSPECTOR");
        inspectorOf[productId] = account;
        emit InspectorAssigned(productId, account);
    }

    function recordInspection(
        uint256 productId,
        string calldata location,
        string calldata quantity,
        string calldata details
    ) external {
        require(products[productId].exists, "UNKNOWN_PRODUCT");
        require(inspectorOf[productId] == msg.sender, "NOT_INSPECTOR");
        Actor memory actor = actors[msg.sender];
        require(actor.role == Role.Inspector && actor.active, "NOT_INSPECTOR");
        _record(productId, Stage.Inspected, location, quantity, details);
    }

    function getProduct(uint256 productId) external view returns (Product memory) {
        require(products[productId].exists, "UNKNOWN_PRODUCT");
        return products[productId];
    }

    function getHistory(uint256 productId) external view returns (TraceEvent[] memory) {
        require(products[productId].exists, "UNKNOWN_PRODUCT");
        return history[productId];
    }

    function historyLength(uint256 productId) external view returns (uint256) {
        return history[productId].length;
    }

    function verifyEvent(uint256 productId, uint256 index) external view returns (bool) {
        require(products[productId].exists, "UNKNOWN_PRODUCT");
        require(index < history[productId].length, "BAD_INDEX");
        TraceEvent memory item = history[productId][index];
        return _hash(
            item.productId,
            item.stage,
            item.actor,
            item.location,
            item.quantity,
            item.details,
            item.timestamp
        ) == item.contentHash;
    }

    function _record(
        uint256 productId,
        Stage stage,
        string calldata location,
        string calldata quantity,
        string calldata details
    ) internal {
        require(bytes(location).length > 0 && bytes(location).length <= 400, "LOCATION");
        require(bytes(quantity).length <= 120, "QUANTITY");
        require(bytes(details).length > 0 && bytes(details).length <= 1200, "DETAILS");
        uint256 timestamp = block.timestamp;
        bytes32 contentHash = _hash(productId, stage, msg.sender, location, quantity, details, timestamp);
        history[productId].push(TraceEvent({
            productId: productId,
            stage: stage,
            actor: msg.sender,
            actorName: actors[msg.sender].name,
            location: location,
            quantity: quantity,
            details: details,
            contentHash: contentHash,
            timestamp: uint64(timestamp)
        }));
        emit StageRecorded(productId, uint8(stage), msg.sender, contentHash, uint64(timestamp));
    }

    function _hash(
        uint256 productId,
        Stage stage,
        address actor,
        string memory location,
        string memory quantity,
        string memory details,
        uint256 timestamp
    ) internal pure returns (bytes32) {
        return keccak256(abi.encode(productId, stage, actor, location, quantity, details, timestamp));
    }

    function _roleAllows(Role role, Stage stage) internal pure returns (bool) {
        if (stage == Stage.Registered || stage == Stage.Inspected) return false;
        if (role == Role.Admin) return true;
        if (role == Role.Farmer) {
            return stage == Stage.Planted || stage == Stage.Growing || stage == Stage.Harvested;
        }
        if (role == Role.Supplier) {
            return stage == Stage.Stored || stage == Stage.InTransit;
        }
        if (role == Role.Market) {
            return stage == Stage.AtMarket || stage == Stage.Sold;
        }
        return false;
    }

    function _canAdvance(Stage current, Stage nextStage) internal pure returns (bool) {
        if (nextStage == Stage.Registered || nextStage == Stage.Inspected) return false;
        if (nextStage == Stage.Harvested && (current == Stage.Planted || current == Stage.Growing)) {
            return true;
        }
        if (uint8(nextStage) == uint8(current)) {
            return nextStage == Stage.Growing || nextStage == Stage.Stored || nextStage == Stage.InTransit;
        }
        return uint8(nextStage) == uint8(current) + 1;
    }
}
