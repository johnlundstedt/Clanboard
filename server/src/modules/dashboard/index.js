import { Hono } from "hono";
import { getDb, getScope, readJson, respond } from "../../web/helpers.js";
import { ensureHolidaysTable } from "./holidays-table.js";
import * as core from "../../core/dashboard.js";

async function migrate(db) {
  // The dashboard has no module of its own for settings; holidays are defined
  // in Admin but provisioned here because this is the module that reads them.
  await ensureHolidaysTable(db);
}

const app = new Hono();

// Household settings used by the dashboard (lat/lon for weather)
app.get("/settings", (c) => respond(c, () => core.weatherSettings(getDb(c), getScope(c).clanId)));

app.post("/settings", (c) =>
  respond(c, async () => {
    const body = await readJson(c);
    return core.updateWeatherSettings(getDb(c), body, getScope(c).clanId);
  })
);

// City-name search via Open-Meteo Geocoding (free, no API key)
app.get("/geocode", (c) => respond(c, () => core.geocode(c.req.query("q"))));

// Reverse geocode (used by the "use my location" button to name the spot)
app.get("/reverse-geocode", (c) =>
  respond(c, () => core.reverseGeocode(c.req.query("lat"), c.req.query("lon")))
);

app.get("/", (c) =>
  respond(c, () =>
    core.getDashboard(
      getDb(c),
      {
        user_id: c.req.query("user_id"),
        timezone: c.get("timezone"),
      },
      getScope(c).clanId
    )
  )
);

export default {
  name: "dashboard",
  navLabel: "Home",
  migrate,
  app,
};