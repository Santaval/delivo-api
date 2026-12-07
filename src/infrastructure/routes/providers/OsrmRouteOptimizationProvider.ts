import IRouteOptimizationProvider, { OptimizationResult, RouteDelivery, RouteVehicle, RouteWaypoint } from "@/domain/routes/providers/IRouteOptimizationProvider";
import InfrastructureError from "@/infrastructure/core/errors/InfrastructureError";

const REQUEST_TIMEOUT_MS = 20_000;

type OsrmTripResponse = {
  code: string;
  message?: string;
  trips?: { geometry: string }[];
  waypoints?: { waypoint_index: number; trips_index: number }[];
};

/**
 * Route optimization through the OSRM `trip` service (OpenStreetMap road network).
 *
 * Used as the fallback when Google Route Optimization fails. Unlike Google it has no live
 * traffic and ignores time windows and costs (today every delivery's window is the whole day,
 * so nothing is lost). It solves the order exactly for small routes (brute force up to ~10
 * stops) and with a heuristic above that.
 *
 * The returned polyline uses the same encoding as Google's (precision 5), so clients draw it
 * unchanged.
 */
export default class OsrmRouteOptimizationProvider implements IRouteOptimizationProvider {
  private readonly baseUrl: string;

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
  }

  async optimize(deliveries: RouteDelivery[], vehicles: RouteVehicle[]): Promise<OptimizationResult> {
    const vehicle = vehicles[0];
    if (!vehicle) throw new InfrastructureError("OSRM optimization needs a vehicle");
    if (deliveries.length === 0) return { visits: [], polyline: "" };

    const roundTrip = this.sameLocation(vehicle.startLocation, vehicle.endLocation);

    // Input order: start, deliveries..., and the end location when it differs from the start.
    // OSRM only supports an open trip with a fixed first and last coordinate.
    const waypoints: RouteWaypoint[] = [
      vehicle.startLocation,
      ...deliveries.map(delivery => delivery.arrivalLocation),
      ...(roundTrip ? [] : [vehicle.endLocation]),
    ];
    waypoints.forEach(waypoint => this.assertValid(waypoint));

    const coordinates = waypoints.map(w => `${w.longitude},${w.latitude}`).join(";");
    const params = new URLSearchParams({
      source: "first",
      roundtrip: String(roundTrip),
      geometries: "polyline",
      overview: "full",
      steps: "false",
    });
    if (!roundTrip) params.set("destination", "last");

    const url = `${this.baseUrl}/trip/v1/driving/${coordinates}?${params.toString()}`;

    let response: Response;
    try {
      response = await fetch(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    } catch (error) {
      throw new InfrastructureError("OSRM trip request failed (network error or timeout)");
    }

    let body: OsrmTripResponse;
    try {
      body = await response.json() as OsrmTripResponse;
    } catch (error) {
      throw new InfrastructureError(`OSRM trip returned an unreadable response (status ${response.status})`);
    }

    if (!response.ok || body.code !== "Ok") {
      throw new InfrastructureError(`OSRM trip failed (status ${response.status}, code ${body.code})`);
    }

    const trip = body.trips?.[0];
    const resultWaypoints = body.waypoints;
    if (!trip || !resultWaypoints || resultWaypoints.length !== waypoints.length) {
      throw new InfrastructureError("OSRM trip returned an incomplete response");
    }
    // A point OSRM cannot connect by road ends up in a separate trip; never return a
    // partial order silently.
    if (body.trips!.length > 1 || resultWaypoints.some(w => w.trips_index !== 0)) {
      throw new InfrastructureError("OSRM could not connect every stop by road");
    }

    // `waypoints[i]` is input coordinate i; `waypoint_index` is its position in the trip.
    // Delivery i sits at input index i + 1 (index 0 is the start).
    const visits = deliveries
      .map((delivery, i) => ({ id: delivery.label, position: resultWaypoints[i + 1].waypoint_index }))
      .sort((a, b) => a.position - b.position)
      .map(({ id }) => ({ id }));

    return { visits, polyline: trip.geometry };
  }

  private sameLocation(a: RouteWaypoint, b: RouteWaypoint): boolean {
    return a.latitude === b.latitude && a.longitude === b.longitude;
  }

  private assertValid(waypoint: RouteWaypoint): void {
    const { latitude, longitude } = waypoint;
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
      throw new InfrastructureError("OSRM optimization got a stop without valid coordinates");
    }
  }
}
