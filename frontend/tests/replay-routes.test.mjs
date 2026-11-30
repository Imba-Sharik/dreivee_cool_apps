import assert from "node:assert/strict";
import test from "node:test";
import { driverStart, orderRoute, rideRoutes } from "../app/ride-routes.ts";

test("replay orders have stable, connected street routes for approach and trip", () => {
  const routes = ["19254", "19255", "19256", "19257"].map(orderRoute);
  assert.equal(new Set(routes).size, 4);
  for (const route of routes) {
    assert.deepEqual(route.pickup[0], driverStart);
    assert.deepEqual(route.pickup.at(-1), route.trip[0]);
    assert.notDeepEqual(route.trip[0], route.trip.at(-1));
  }
  assert.equal(orderRoute("19254"), routes[0]);
  assert.equal(orderRoute("market"), rideRoutes.market);
  assert.equal(orderRoute("theatre"), rideRoutes.theatre);
});
