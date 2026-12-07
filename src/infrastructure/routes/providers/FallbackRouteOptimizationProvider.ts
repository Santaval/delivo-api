import IRouteOptimizationProvider, { OptimizationResult, RouteDelivery, RouteVehicle } from "@/domain/routes/providers/IRouteOptimizationProvider";

/**
 * Tries the primary optimizer and, if it throws, the fallback one (Google first, OSRM second).
 * When both fail, the fallback's error propagates to the central error handler.
 */
export default class FallbackRouteOptimizationProvider implements IRouteOptimizationProvider {
  constructor(
    private readonly primary: IRouteOptimizationProvider,
    private readonly fallback: IRouteOptimizationProvider,
    private readonly fallbackName: string,
  ) { }

  async optimize(deliveries: RouteDelivery[], vehicles: RouteVehicle[]): Promise<OptimizationResult> {
    try {
      return await this.primary.optimize(deliveries, vehicles);
    } catch (primaryError) {
      const reason = primaryError instanceof Error ? primaryError.message : String(primaryError);
      console.warn(`Route optimization: primary provider failed (${reason}); falling back to ${this.fallbackName}.`);
      return await this.fallback.optimize(deliveries, vehicles);
    }
  }
}
