-- SATGest pasa a ser solo un sistema de ticketing de reparaciones: se retiran la facturación
-- (facturas, cobros, VeriFactu), el inventario (productos, proveedores, stock, solicitudes de
-- repuestos), la agenda de citas y las tarifas por técnico. Se conservan los presupuestos.

-- Datos que dejan de tener sentido o apuntan a valores de enumeración que desaparecen.
UPDATE "TicketActivity" SET "type" = 'SISTEMA' WHERE "type" IN ('REPUESTO', 'FACTURA');
DELETE FROM "OutboundMessage" WHERE "event" = 'FACTURA_EMITIDA';
DELETE FROM "MessageTemplate" WHERE "event" = 'FACTURA_EMITIDA';
DELETE FROM "Counter" WHERE "key" = 'PRODUCT' OR "key" LIKE 'INVOICE-%';
UPDATE "CompanySettings"
   SET "privacyNotice" = REPLACE("privacyNotice", 'gestionar la reparación del equipo, la facturación y las comunicaciones', 'gestionar la reparación del equipo y las comunicaciones');

-- AlterEnum
BEGIN;
CREATE TYPE "ActivityType_new" AS ENUM ('NOTA', 'COMENTARIO_TECNICO', 'DIAGNOSTICO', 'PRUEBA', 'SOLUCION', 'CAMBIO_ESTADO', 'ASIGNACION', 'FOTO', 'MATERIAL', 'TIEMPO', 'PRESUPUESTO', 'MENSAJE', 'ENTREGA', 'CONTROL_CALIDAD', 'GARANTIA', 'SISTEMA');
ALTER TABLE "TicketActivity" ALTER COLUMN "type" TYPE "ActivityType_new" USING ("type"::text::"ActivityType_new");
ALTER TYPE "ActivityType" RENAME TO "ActivityType_old";
ALTER TYPE "ActivityType_new" RENAME TO "ActivityType";
DROP TYPE "ActivityType_old";
COMMIT;

-- AlterEnum
BEGIN;
CREATE TYPE "NotificationEvent_new" AS ENUM ('EQUIPO_REGISTRADO', 'TICKET_ABIERTO', 'DIAGNOSTICO_COMPLETADO', 'PRESUPUESTO_ENVIADO', 'PRESUPUESTO_APROBADO', 'REPARACION_RETRASADA', 'REPARACION_TERMINADA', 'LISTO_PARA_RECOGER', 'EQUIPO_ENTREGADO', 'MENSAJE_SAT', 'ACCESO_PORTAL', 'RESTABLECER_CONTRASENA');
ALTER TABLE "MessageTemplate" ALTER COLUMN "event" TYPE "NotificationEvent_new" USING ("event"::text::"NotificationEvent_new");
ALTER TABLE "OutboundMessage" ALTER COLUMN "event" TYPE "NotificationEvent_new" USING ("event"::text::"NotificationEvent_new");
ALTER TYPE "NotificationEvent" RENAME TO "NotificationEvent_old";
ALTER TYPE "NotificationEvent_new" RENAME TO "NotificationEvent";
DROP TYPE "NotificationEvent_old";
COMMIT;

-- DropForeignKey
ALTER TABLE "TicketMaterial" DROP CONSTRAINT "TicketMaterial_productId_fkey";

-- DropForeignKey
ALTER TABLE "TicketMaterial" DROP CONSTRAINT "TicketMaterial_serialId_fkey";

-- DropForeignKey
ALTER TABLE "PartRequest" DROP CONSTRAINT "PartRequest_ticketId_fkey";

-- DropForeignKey
ALTER TABLE "PartRequest" DROP CONSTRAINT "PartRequest_productId_fkey";

-- DropForeignKey
ALTER TABLE "PartRequest" DROP CONSTRAINT "PartRequest_supplierId_fkey";

-- DropForeignKey
ALTER TABLE "PartRequest" DROP CONSTRAINT "PartRequest_requestedById_fkey";

-- DropForeignKey
ALTER TABLE "QuoteLine" DROP CONSTRAINT "QuoteLine_productId_fkey";

-- DropForeignKey
ALTER TABLE "Invoice" DROP CONSTRAINT "Invoice_clientId_fkey";

-- DropForeignKey
ALTER TABLE "Invoice" DROP CONSTRAINT "Invoice_ticketId_fkey";

-- DropForeignKey
ALTER TABLE "Invoice" DROP CONSTRAINT "Invoice_quoteId_fkey";

-- DropForeignKey
ALTER TABLE "Invoice" DROP CONSTRAINT "Invoice_rectifiedInvoiceId_fkey";

-- DropForeignKey
ALTER TABLE "Invoice" DROP CONSTRAINT "Invoice_createdById_fkey";

-- DropForeignKey
ALTER TABLE "Invoice" DROP CONSTRAINT "Invoice_issuedById_fkey";

-- DropForeignKey
ALTER TABLE "InvoiceLine" DROP CONSTRAINT "InvoiceLine_invoiceId_fkey";

-- DropForeignKey
ALTER TABLE "InvoiceLine" DROP CONSTRAINT "InvoiceLine_productId_fkey";

-- DropForeignKey
ALTER TABLE "Payment" DROP CONSTRAINT "Payment_invoiceId_fkey";

-- DropForeignKey
ALTER TABLE "Payment" DROP CONSTRAINT "Payment_userId_fkey";

-- DropForeignKey
ALTER TABLE "Product" DROP CONSTRAINT "Product_supplierId_fkey";

-- DropForeignKey
ALTER TABLE "ProductSerial" DROP CONSTRAINT "ProductSerial_productId_fkey";

-- DropForeignKey
ALTER TABLE "StockMovement" DROP CONSTRAINT "StockMovement_productId_fkey";

-- DropForeignKey
ALTER TABLE "StockMovement" DROP CONSTRAINT "StockMovement_ticketId_fkey";

-- DropForeignKey
ALTER TABLE "StockMovement" DROP CONSTRAINT "StockMovement_supplierId_fkey";

-- DropForeignKey
ALTER TABLE "StockMovement" DROP CONSTRAINT "StockMovement_userId_fkey";

-- DropForeignKey
ALTER TABLE "Appointment" DROP CONSTRAINT "Appointment_technicianId_fkey";

-- DropForeignKey
ALTER TABLE "Appointment" DROP CONSTRAINT "Appointment_clientId_fkey";

-- DropForeignKey
ALTER TABLE "Appointment" DROP CONSTRAINT "Appointment_ticketId_fkey";

-- DropForeignKey
ALTER TABLE "Appointment" DROP CONSTRAINT "Appointment_branchId_fkey";

-- DropForeignKey
ALTER TABLE "Appointment" DROP CONSTRAINT "Appointment_createdById_fkey";

-- DropIndex
DROP INDEX "TicketMaterial_serialId_key";

-- DropIndex
DROP INDEX "TicketMaterial_productId_idx";

-- AlterTable
ALTER TABLE "CompanySettings" DROP COLUMN "iban",
DROP COLUMN "invoiceFooter",
DROP COLUMN "invoiceSeries",
DROP COLUMN "paymentTermsDays",
DROP COLUMN "rectificativeSeries",
DROP COLUMN "simplifiedSeries",
DROP COLUMN "verifactuEnabled";

-- AlterTable
ALTER TABLE "User" DROP COLUMN "hourlyRate";

-- AlterTable
ALTER TABLE "TimeEntry" DROP COLUMN "billable";

-- AlterTable
ALTER TABLE "TicketMaterial" DROP COLUMN "productId",
DROP COLUMN "serialId",
DROP COLUMN "unitCost";

-- AlterTable
ALTER TABLE "QuoteLine" DROP COLUMN "productId";

-- DropTable
DROP TABLE "PartRequest";

-- DropTable
DROP TABLE "Invoice";

-- DropTable
DROP TABLE "InvoiceLine";

-- DropTable
DROP TABLE "Payment";

-- DropTable
DROP TABLE "Supplier";

-- DropTable
DROP TABLE "Product";

-- DropTable
DROP TABLE "ProductSerial";

-- DropTable
DROP TABLE "StockMovement";

-- DropTable
DROP TABLE "Appointment";

-- DropEnum
DROP TYPE "PartRequestStatus";

-- DropEnum
DROP TYPE "StockMovementType";

-- DropEnum
DROP TYPE "SerialStatus";

-- DropEnum
DROP TYPE "InvoiceType";

-- DropEnum
DROP TYPE "InvoiceStatus";

-- DropEnum
DROP TYPE "PaymentStatus";

-- DropEnum
DROP TYPE "PaymentMethod";

-- DropEnum
DROP TYPE "VerifactuStatus";

-- DropEnum
DROP TYPE "AppointmentType";

-- DropEnum
DROP TYPE "AppointmentStatus";

