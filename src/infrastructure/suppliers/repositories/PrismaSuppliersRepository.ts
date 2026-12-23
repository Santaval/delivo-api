import { ANONYMOUS_SUPPLIER_NAME, Supplier } from "@/domain/suppliers/entities/Supplier";
import { ISupplierRepository } from "@/domain/suppliers/repositories/ISupplierRepository";
import { prisma } from "@/infrastructure/prisma/client";
import { PrismaSupplierMapper } from "../mappers/PrismaSupplierMapper";
import DatabaseError from "@/infrastructure/core/errors/DatabaseError";
import DatabaseInsertError from "@/infrastructure/core/errors/DatabaseInsertError";
import { Prisma } from "@/infrastructure/prisma/generated/prisma/client";

export default class PrismaSuppliersRepository implements ISupplierRepository {

  private readonly client: Prisma.TransactionClient;

  constructor(client?: Prisma.TransactionClient) {
    this.client = client || prisma;
  }

  /**
   * Fetch all suppliers from the database.
   * @returns A promise that resolves to an array of Supplier entities. 
   */
  async all(): Promise<Supplier[]> {
    try {
      const suppliers = await this.client.supplier.findMany();
      return suppliers.map((supplier) => PrismaSupplierMapper.toDomain(supplier));
    } catch (error) {
      console.error("Error fetching suppliers:", error);
      throw new DatabaseError("Could not fetch suppliers");
    }
  }

  /**
   * Find a supplier by a specific field.
   * @param value The value to search for.
   * @param field The field to search in (defaults to "id").
   * @returns A promise that resolves to a Supplier entity or null if not found.
   */
  async find(value: string, field?: string): Promise<Supplier | null> {
    try {
      const supplier = await this.client.supplier.findFirst({
        where: {
          [field || "id"]: value,
        },
      });
      return supplier ? PrismaSupplierMapper.toDomain(supplier) : null;
    } catch (error) {
      console.error("Error finding supplier:", error);
      throw new DatabaseError("Could not find supplier");
    }
  }

  /**
   * Create a new supplier in the database.
   * @param supplier The Supplier entity to create.
   * @returns A promise that resolves when the supplier is created.
   */
  async create(supplier: Supplier): Promise<void> {
    try {
      await this.client.supplier.create(PrismaSupplierMapper.toPersistence(supplier));
    } catch (error) {
      console.error("Error creating supplier:", error);
      throw new DatabaseInsertError("Could not create supplier");
    }
  }

  /**
   * Update an existing supplier in the database.
   * @param supplier The Supplier entity to update.
   * @returns A promise that resolves when the supplier is updated.
   */
  async update(supplier: Supplier): Promise<void> {
    try {
      await this.client.supplier.update({
        where: { id: supplier.id },
        data: PrismaSupplierMapper.toPersistence(supplier).data,
      });
    } catch (error) {
      console.error("Error updating supplier:", error);
      throw new DatabaseInsertError("Could not update supplier");
    }
  }

  /**
   * Delete a supplier from the database.
   * @param supplierId The ID of the supplier to delete.
   * @returns A promise that resolves when the supplier is deleted.
   */
  async delete(supplierId: string): Promise<void> {
    try {
      await this.client.supplier.delete({
        where: { id: supplierId },
      });
    } catch (error) {
      console.error("Error deleting supplier:", error);
      throw new DatabaseInsertError("Could not delete supplier");
    }
  }

  /**
   * Find all suppliers for a specific company.
   * @param companyId The ID of the company.
   * @returns A promise that resolves to an array of Supplier entities.
   */
  async findByCompanyId(companyId: string): Promise<Supplier[]> {
    try {
      const suppliers = await this.client.supplier.findMany({
        where: { companyId },
      });
      return suppliers.map((supplier) => PrismaSupplierMapper.toDomain(supplier));
    } catch (error) {
      console.error("Error finding suppliers by company:", error);
      throw new DatabaseError("Could not find suppliers by company");
    }
  }

  /**
   * Create the anonymous supplier of a company. A supplier that already has the reserved
   * name is marked as anonymous (and restored if soft-deleted) instead of duplicated.
   * @param companyId The ID of the company.
   * @returns A promise that resolves to the anonymous Supplier entity.
   */
  async createAnonymous(companyId: string): Promise<Supplier> {
    const where = { name_companyId: { name: ANONYMOUS_SUPPLIER_NAME, companyId } };
    try {
      const supplier = await this.client.supplier.upsert({
        where,
        create: { name: ANONYMOUS_SUPPLIER_NAME, companyId, isAnonymous: true },
        update: { isAnonymous: true, deletedAt: null },
      });
      return PrismaSupplierMapper.toDomain(supplier);
    } catch (error) {
      // A concurrent call may have inserted it between the upsert's read and write.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        const existing = await this.client.supplier.findUnique({ where });
        if (existing) return PrismaSupplierMapper.toDomain(existing);
      }
      console.error("Error creating anonymous supplier:", error);
      throw new DatabaseInsertError("Could not create anonymous supplier");
    }
  }

  /**
   * Find the anonymous supplier of a company, creating it if it is missing.
   * @param companyId The ID of the company.
   * @returns A promise that resolves to the anonymous Supplier entity.
   */
  async findAnonymousByCompany(companyId: string): Promise<Supplier> {
    try {
      const supplier = await this.client.supplier.findFirst({
        where: { companyId, isAnonymous: true },
      });
      return supplier ? PrismaSupplierMapper.toDomain(supplier) : await this.createAnonymous(companyId);
    } catch (error) {
      console.error("Error finding anonymous supplier:", error);
      throw new DatabaseError("Could not find anonymous supplier");
    }
  }
}
