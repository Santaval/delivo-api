# Domain model

The schema lives in [`src/infrastructure/prisma/schema.prisma`](../src/infrastructure/prisma/schema.prisma) and has evolved through 28 versioned Prisma migrations. Every business table is scoped to a `Company`, which is the tenant boundary.

- [Entity-relationship diagram](#entity-relationship-diagram)
- [Aggregates](#aggregates)
- [State machines](#state-machines)
- [Data integrity rules](#data-integrity-rules)

---

## Entity-relationship diagram

```mermaid
erDiagram
    User ||--o{ UserCompany : "belongs to"
    User ||--o{ Route : drives
    Company ||--o{ UserCompany : "has members"
    User ||--o{ CompanyInvitation : "sends"
    Company ||--o{ CompanyInvitation : "has"
    Company ||--o| CreditBalance : "has"
    Company ||--o{ CreditLedgerEntry : "has"

    Company ||--o{ Client : owns
    Company ||--o{ Product : owns
    Company ||--o{ PaymentMethod : configures
    Company ||--o{ ClientBill : issues
    Company ||--o{ Route : plans
    Company ||--o{ Supplier : owns
    Company ||--o{ SupplierBill : records
    Company ||--o{ PurchaseItem : catalogs
    Company ||--o{ TaxPeriod : declares

    Client ||--o{ ClientBill : "orders"
    ClientBill ||--o{ ClientBillItem : contains
    Product ||--o{ ClientBillItem : "priced from"
    ClientBill ||--o{ ClientPayment : "paid by"
    PaymentMethod ||--o{ ClientPayment : "used in"

    Route ||--o{ RoutePoint : stops
    Route ||--o| RouteDriverLocation : "last known position"
    ClientBill ||--o| RoutePoint : "delivered at"

    Supplier ||--o{ SupplierBill : bills
    SupplierBill ||--o{ SupplierBillItem : contains
    Supplier ||--o{ SupplierPurchaseItem : sells
    PurchaseItem ||--o{ SupplierPurchaseItem : "bought from"
    PurchaseItem |o--o{ SupplierBillItem : "bought as"
    SupplierBill ||--o{ SupplierPayment : "paid by"
    PaymentMethod ||--o{ SupplierPayment : "used in"

    User {
      uuid id PK
      string email UK
      string name
      string surnames
    }
    Company {
      uuid id PK
      string name
    }
    UserCompany {
      uuid id PK
      uuid userId FK
      uuid companyId FK
      enum role "OWNER | ADMIN | DEALER"
    }
    CompanyInvitation {
      uuid id PK
      string email
      enum role
      enum status "PENDING | ACCEPTED | REVOKED | EXPIRED"
      string token UK
      datetime expiresAt
    }
    CreditBalance {
      uuid companyId PK
      int balance "cached ledger sum, floor -5"
    }
    CreditLedgerEntry {
      uuid id PK
      uuid companyId FK
      int delta
      enum reason "WELCOME_GRANT | PURCHASE | BILL_ISSUED | REFUND | ADMIN_ADJUSTMENT"
      int balanceAfter
      string billId UK
      string providerTransactionId UK
    }
    Client {
      uuid id PK
      string name
      string phoneNumber
      string email
      decimal lat
      decimal lng
      datetime deletedAt
    }
    Product {
      uuid id PK
      string name
      decimal grossPrice
      decimal ivaRate "default 13.00"
      datetime deletedAt
    }
    ClientBill {
      uuid id PK
      int number UK "autoincrement"
      enum status "PENDING | PAID | CANCELLED"
      enum deliveryStatus
      decimal subtotal
      decimal ivaTotal
      decimal total
      decimal paid
    }
    ClientBillItem {
      uuid id PK
      decimal unitGrossPrice
      decimal ivaRate
      decimal quantity
    }
    ClientPayment {
      uuid id PK
      decimal amount
    }
    PaymentMethod {
      uuid id PK
      string name
    }
    Route {
      uuid id PK
      string name
      enum status "CREATED | STARTED | COMPLETED"
      text polyline
      uuid driverId FK "nullable"
    }
    RouteDriverLocation {
      uuid routeId PK, FK "ON DELETE CASCADE"
      uuid driverId
      float lat
      float lng
      float heading "nullable"
      float speed "nullable"
      float accuracy "nullable"
      datetime recordedAt "device clock"
    }
    RoutePoint {
      uuid id PK
      enum status "CREATED | VISITED | SKIPPED"
      int index
      text polyline
      uuid billId UK
    }
    Supplier {
      uuid id PK
      string name
      string phoneNumber "nullable"
      string email "nullable"
      boolean isAnonymous
      datetime deletedAt
    }
    PurchaseItem {
      uuid id PK
      string name
      string description "nullable"
      decimal defaultUnitPrice "nullable, before IVA"
      decimal ivaRate "default 13.00"
      boolean deductible
      datetime deletedAt
    }
    SupplierPurchaseItem {
      uuid supplierId PK, FK
      uuid purchaseItemId PK, FK
      decimal unitPrice "nullable, before IVA"
    }
    SupplierBill {
      uuid id PK
      string number "nullable"
      datetime issueDate
      enum status "PENDING | PAID | CANCELLED"
      decimal subtotal
      decimal ivaTotal
      decimal total
      decimal paid
      string notes "nullable"
      uuid createdByUserId "nullable"
      uuid supplierId FK
    }
    SupplierBillItem {
      uuid id PK
      uuid purchaseItemId FK "nullable"
      string description "item name snapshot"
      decimal quantity
      decimal unitPrice
      decimal ivaRate
      boolean deductible
      decimal ivaAmount
      decimal lineTotal
    }
    SupplierPayment {
      uuid id PK
      decimal amount
    }
```

> `Supplier`, `PurchaseItem`, `SupplierPurchaseItem`, `SupplierBill` (an outcome), `SupplierBillItem` and `SupplierPayment` model purchases; `TaxPeriod` models the monthly IVA declaration (IVA collected − deductible IVA = IVA payable). The schema is ahead of the outcome endpoints and tax-reporting features that will use it.

## Aggregates

| Aggregate | Root | Notes |
|---|---|---|
| **Identity** | `User` | Created on the first Google/Apple sign-in. Has no password column: authentication is delegated to the identity providers. |
| **Company** | `Company` | The tenant. Memberships (`UserCompany`) carry a role, and invitations carry a single-use token and a 7-day expiry. |
| **Credits** | `CreditBalance`, `CreditLedgerEntry` | One `CreditBalance` per company: a cached sum of its ledger, updated in the same transaction as every ledger insert. `CreditLedgerEntry` is append-only (the audit trail); `billId` and `providerTransactionId` are unique, so a bill is charged once and a provider transaction is applied once. A new company gets 50 `WELCOME_GRANT` credits in the same transaction as the company. |
| **Client** | `Client` | Optional geolocation used as the delivery destination. Name, phone and email are each unique per company. |
| **Product** | `Product` | Stores the gross price and the IVA rate. Order lines snapshot both at the time of sale. |
| **Order** | `ClientBill` | Order lines, running totals (`subtotal`, `ivaTotal`, `total`, `paid`), payment and delivery status, and a sequential human-readable `number`. |
| **Route** | `Route` | An ordered list of `RoutePoint`s, each tied to exactly one order (`billId` is unique, so an order can only be on one route). Stores the encoded polylines returned by the optimizer. Optionally has a `driver` (`User`, nullable `driverId`, `ON DELETE SET NULL`); the driver must be a `DEALER`/`ADMIN`/`OWNER` member of the route's company. |
| **Supplier** | `Supplier` | Name is unique per company. Every company has exactly one anonymous supplier (`isAnonymous`, stored as `Proveedor anónimo`), used for outcomes where no supplier is picked. |
| **Purchase item** | `PurchaseItem` | Per-company catalog of what the company buys. Linked many-to-many to suppliers through `SupplierPurchaseItem`, which holds that supplier's usual price. |
| **Outcome** | `SupplierBill` | Always has a supplier. Lines (`SupplierBillItem`) reference a purchase item (null only on older rows) and snapshot its name. Partial payments (`SupplierPayment`) use the company's `PaymentMethod`s. |

## State machines

### Order delivery status

```mermaid
stateDiagram-v2
    [*] --> PENDING : order created
    PENDING --> ON_ROUTE : added to a route
    ON_ROUTE --> PENDING : removed from route
    ON_ROUTE --> IN_TRANSIT : route started (optimized)
    IN_TRANSIT --> DELIVERED : stop completed
    PENDING --> DELIVERED : marked delivered manually
    IN_TRANSIT --> PENDING : stop skipped and route closed
    DELIVERED --> [*]
    RETURNED --> [*]
```

- Order lines can only be added or removed while the order is **not** `DELIVERED` or `RETURNED`.
- "Open" orders are `PENDING | ON_ROUTE | IN_TRANSIT`. "Billed" orders are `DELIVERED`.

### Order payment status

```mermaid
stateDiagram-v2
    [*] --> PENDING
    PENDING --> PENDING : partial payment (paid < total)
    PENDING --> PAID : payment brings paid ≥ total
```

(`CANCELLED` is reserved in the `BillStatus` enum.)

Payments are accepted only for `DELIVERED` orders, and a payment that would take `paid` above `total` is rejected.

### Route and stops

```mermaid
stateDiagram-v2
    direction LR
    state Route {
      [*] --> CREATED
      CREATED --> STARTED : POST /routes/:id/start
      STARTED --> COMPLETED : every stop VISITED or SKIPPED
    }
    state RoutePoint {
      [*] --> P_CREATED
      P_CREATED --> VISITED
      P_CREATED --> SKIPPED
    }
```

### Invitation and credits

| Machine | States | Transitions |
|---|---|---|
| `CompanyInvitation.status` | `PENDING → ACCEPTED \| REVOKED \| EXPIRED` | Only a `PENDING`, unexpired invitation sent to the caller's own email can be accepted |
| `CreditBalance.balance` | integer, may go down to `-5` | Only moves together with a ledger entry. Consuming a credit is a single conditional `UPDATE` that refuses to cross the floor; grants, refunds and admin adjustments never check it |

## Data integrity rules

- **Tenant scoping:** every business row has a `companyId` foreign key, and repositories always filter by it.
- **Soft delete:** `Client` and `Product` have a `deletedAt` column. Deleting sets the timestamp, and reads exclude soft-deleted rows, so historic orders keep pointing to valid rows. `Supplier` and `PurchaseItem` have the same column, ready for their delete endpoints.
- **Money:** every monetary column is `DECIMAL(12,2)` and rates are `DECIMAL(5,2)`. Coordinates are `DECIMAL(10,8)` / `DECIMAL(11,8)`.
- **Restrictive foreign keys:** relations use the default `ON DELETE RESTRICT`. Tenant deletion is therefore explicit and ordered from leaves to root (see [account deletion](account-deletion.md)) rather than relying on implicit cascades.
- **Uniqueness:** `(userId, companyId)` membership, `(email, companyId)` invitation, `(name|phone|email, companyId)` client, `(name, companyId)` supplier and purchase item, and `(month, year, companyId)` tax period.
