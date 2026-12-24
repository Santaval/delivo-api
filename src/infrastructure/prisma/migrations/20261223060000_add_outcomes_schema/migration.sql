-- AlterTable
ALTER TABLE `Supplier` ADD COLUMN `deletedAt` DATETIME(3) NULL,
    ADD COLUMN `email` VARCHAR(191) NULL,
    ADD COLUMN `isAnonymous` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `phoneNumber` VARCHAR(191) NULL;

-- Data: supplier names were not unique until now. Keep the oldest row of each
-- (name, companyId) and suffix the others with their id, so the unique index can be built.
-- 152 + 39 characters = 191, the column width.
UPDATE `Supplier` AS `s`
JOIN (
    SELECT `id`, ROW_NUMBER() OVER (PARTITION BY `companyId`, `name` ORDER BY `createdAt`, `id`) AS `rn`
    FROM `Supplier`
) AS `d` ON `d`.`id` = `s`.`id`
SET `s`.`name` = CONCAT(LEFT(`s`.`name`, 152), ' (', `s`.`id`, ')')
WHERE `d`.`rn` > 1;

-- CreateIndex
CREATE UNIQUE INDEX `Supplier_name_companyId_key` ON `Supplier`(`name`, `companyId`);

-- Data: a company that already has a supplier with the reserved name keeps it as its
-- anonymous supplier. The collation is case- and accent-insensitive, so this also matches
-- variants such as 'proveedor anonimo' and normalizes them to the canonical name.
UPDATE `Supplier`
SET `isAnonymous` = true, `name` = 'Proveedor anónimo'
WHERE `name` = 'Proveedor anónimo';

-- Data: every other existing company gets its anonymous supplier.
-- Idempotent: the NOT EXISTS guard means re-running this inserts nothing.
INSERT INTO `Supplier` (`id`, `name`, `isAnonymous`, `companyId`, `createdAt`, `updatedAt`)
SELECT UUID(), 'Proveedor anónimo', true, `c`.`id`, NOW(3), NOW(3)
FROM `Company` AS `c`
WHERE NOT EXISTS (
    SELECT 1 FROM `Supplier` AS `s` WHERE `s`.`companyId` = `c`.`id` AND `s`.`isAnonymous` = true
);

-- AlterTable
ALTER TABLE `SupplierBill` ADD COLUMN `createdByUserId` VARCHAR(191) NULL,
    ADD COLUMN `notes` VARCHAR(500) NULL,
    ADD COLUMN `paid` DECIMAL(12, 2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE `SupplierBillItem` ADD COLUMN `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    ADD COLUMN `purchaseItemId` VARCHAR(191) NULL,
    ADD COLUMN `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3);

-- CreateTable
CREATE TABLE `PurchaseItem` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `description` VARCHAR(191) NULL,
    `defaultUnitPrice` DECIMAL(12, 2) NULL,
    `ivaRate` DECIMAL(5, 2) NOT NULL DEFAULT 13.00,
    `deductible` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `deletedAt` DATETIME(3) NULL,
    `companyId` VARCHAR(191) NOT NULL,

    UNIQUE INDEX `PurchaseItem_name_companyId_key`(`name`, `companyId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `SupplierPurchaseItem` (
    `supplierId` VARCHAR(191) NOT NULL,
    `purchaseItemId` VARCHAR(191) NOT NULL,
    `unitPrice` DECIMAL(12, 2) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `SupplierPurchaseItem_purchaseItemId_idx`(`purchaseItemId`),
    PRIMARY KEY (`supplierId`, `purchaseItemId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `SupplierPayment` (
    `id` VARCHAR(191) NOT NULL,
    `amount` DECIMAL(12, 2) NOT NULL,
    `methodId` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `billId` VARCHAR(191) NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `SupplierBill_companyId_issueDate_idx` ON `SupplierBill`(`companyId`, `issueDate`);

-- AddForeignKey
ALTER TABLE `PurchaseItem` ADD CONSTRAINT `PurchaseItem_companyId_fkey` FOREIGN KEY (`companyId`) REFERENCES `Company`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `SupplierPurchaseItem` ADD CONSTRAINT `SupplierPurchaseItem_supplierId_fkey` FOREIGN KEY (`supplierId`) REFERENCES `Supplier`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `SupplierPurchaseItem` ADD CONSTRAINT `SupplierPurchaseItem_purchaseItemId_fkey` FOREIGN KEY (`purchaseItemId`) REFERENCES `PurchaseItem`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `SupplierBillItem` ADD CONSTRAINT `SupplierBillItem_purchaseItemId_fkey` FOREIGN KEY (`purchaseItemId`) REFERENCES `PurchaseItem`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `SupplierPayment` ADD CONSTRAINT `SupplierPayment_methodId_fkey` FOREIGN KEY (`methodId`) REFERENCES `PaymentMethod`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `SupplierPayment` ADD CONSTRAINT `SupplierPayment_billId_fkey` FOREIGN KEY (`billId`) REFERENCES `SupplierBill`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
