-- CreateTable
CREATE TABLE `Category` (
    `id` CHAR(36) NOT NULL,
    `name` VARCHAR(64) NOT NULL,
    `type` ENUM('income', 'expense') NOT NULL,
    `aliases` VARCHAR(512) NULL,
    `createdAt` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),
    `updatedAt` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `PayType` (
    `id` CHAR(36) NOT NULL,
    `name` VARCHAR(64) NOT NULL,
    `aliases` VARCHAR(512) NULL,
    `createdAt` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),
    `updatedAt` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AlterTable
ALTER TABLE `Transaction`
    ADD COLUMN `currency` VARCHAR(8) NOT NULL DEFAULT 'CNY',
    ADD COLUMN `timeSlot` ENUM('morning', 'noon', 'afternoon', 'evening', 'night') NULL,
    ADD COLUMN `categoryId` CHAR(36) NULL,
    ADD COLUMN `payTypeId` CHAR(36) NULL,
    ADD COLUMN `location` VARCHAR(255) NULL,
    ADD COLUMN `sourceText` TEXT NULL,
    ADD COLUMN `confidence` DECIMAL(5, 4) NULL,
    MODIFY `notes` VARCHAR(1024) NULL,
    DROP COLUMN `category`;

-- CreateIndex
CREATE INDEX `Transaction_categoryId_idx` ON `Transaction`(`categoryId`);
CREATE INDEX `Transaction_payTypeId_idx` ON `Transaction`(`payTypeId`);

-- AddForeignKey
ALTER TABLE `Transaction` ADD CONSTRAINT `Transaction_categoryId_fkey` FOREIGN KEY (`categoryId`) REFERENCES `Category`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `Transaction` ADD CONSTRAINT `Transaction_payTypeId_fkey` FOREIGN KEY (`payTypeId`) REFERENCES `PayType`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
