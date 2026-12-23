import { Supplier } from "@/domain/suppliers/entities/Supplier";

export interface ISupplierRepository {
  all(): Promise<Supplier[]>;
  create(supplier: Supplier): Promise<void>;
  find(value: string, field?: string): Promise<Supplier | null>;
  update(supplier: Supplier): Promise<void>;
  delete(supplierId: string): Promise<void>;
  findByCompanyId(companyId: string): Promise<Supplier[]>;
  /** Create the company's anonymous supplier, or mark the one already holding its name. */
  createAnonymous(companyId: string): Promise<Supplier>;
  /** The company's anonymous supplier, created on the spot if it is missing. */
  findAnonymousByCompany(companyId: string): Promise<Supplier>;
}
