const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const ts = require("typescript");

// Load the same TypeScript modules used by the MapLibre view and its schematic fallback.
require.extensions[".ts"] = (module, filename) => {
  const { outputText } = ts.transpileModule(readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  });
  module._compile(outputText, filename);
};

const { driverStart, orderRoute, rideRoutes } = require("../app/ride-routes.ts");
const { afterDropoff, driveTo, drivePosition, routeFrom, travelDuration } = require("../app/district-navigation.ts");
const geography = require("../app/shift/data/yakutsk-demo-routes.json");
const districts = require("../app/shift/data/yakutsk-districts.json");
const { events } = require("../app/shift/data/events.json");
const data = require("../app/yakutsk-road-paths.json");

test("relocation accounts for pickup demand, driving time and district preferences", () => {
  const park = orderRoute("111", true).trip.at(-1);
  const pickups = ["Центр", "Центр", "Автодорожный"];
  assert.equal(afterDropoff(park, "Автодорожный", pickups).district, "Центр");
  assert.equal(afterDropoff(park, "Автодорожный", [...pickups, "Автодорожный"]).district, undefined);
  assert.equal(afterDropoff(park, "Автодорожный", pickups, "Автодорожный").district, undefined);
  const airport = orderRoute("109", true).trip.at(-1);
  assert.equal(afterDropoff(airport, "Аэропорт", ["Центр", "Центр"]).district, undefined);
});
const edges = new Set();
function record(path) {
  for (let i = 1; i < path.length; i++) edges.add(path[i - 1] + "/" + path[i]);
}
for (const directions of Object.values(data.paths)) {
  for (const path of Object.values(directions)) record(path.map(id => data.coordinates[id]));
}
for (const legs of Object.values(rideRoutes)) { record(legs.pickup); record(legs.trip); }

function followsRoad(path) {
  assert.ok(path.length > 2);
  for (let i = 1; i < path.length; i++) {
    assert.ok(edges.has(path[i - 1] + "/" + path[i]), "unexpected street segment at " + path[i]);
  }
}

test("feed and smart orders use directed road geometry all the way through pickup and dropoff", () => {
  geography.routes.forEach(([a, b], i) => {
    for (const [id, from, to] of [[104 + i, a, b], [201 + i, b, a]]) {
      const route = orderRoute(String(id), true);
      followsRoad(route.pickup);
      followsRoad(route.trip);
      assert.deepEqual(route.pickup[0], driverStart);
      assert.deepEqual(route.pickup.at(-1), route.trip[0]);
      assert.deepEqual(route.trip, data.paths[from][to].map(index => data.coordinates[index]));
      assert.deepEqual(route.addresses, [geography.places[from].point, geography.places[to].point]);
    }
  });
});

test("pickup from the previous dropoff stays on directed streets", () => {
  const origin = orderRoute("109", true).trip.at(-1);
  for (const id of ["104", "107", "202", "market", "theatre"]) {
    const pickup = orderRoute(id, true).pickup;
    const path = routeFrom(origin, pickup);
    assert.deepEqual(path[0], origin);
    assert.deepEqual(path.at(-1), pickup.at(-1));
    followsRoad(path);
  }
});

test("districts and event exits use roads, including when redirected mid-segment", () => {
  for (const name of Object.keys(districts)) followsRoad(driveTo(name, driverStart, 0).coordinates);
  for (const [id, event] of Object.entries(events)) {
    const drive = driveTo(event.district, driverStart, 0, undefined, id);
    assert.equal(drive.exitName, event.exitName);
    followsRoad(drive.coordinates);
    const midway = drivePosition(drive, travelDuration * .43);
    const pickup = orderRoute("109", true).pickup;
    const next = routeFrom(midway, pickup);
    assert.ok(Math.hypot(midway[0] - next[0][0], midway[1] - next[0][1]) < 1e-8);
    assert.deepEqual(next.at(-1), pickup.at(-1));
    followsRoad(next.slice(1)); // The first partial segment begins between recorded vertices.
  }
});
