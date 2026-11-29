import {
  olaDirections,
  olaGeocode,
  olaPlaceDetails,
  olaPlacesAutocomplete,
  olaPlacesTextSearch,
} from "../features/realtime/providers/ola-maps";

const ctx = {
  userId: "baseline-verification",
  conversationId: "baseline-verification",
  requestId: "baseline-verification",
};

const origin = await olaGeocode("Meerut, Uttar Pradesh, India", ctx);
const destination = await olaGeocode("Connaught Place, Delhi, India", ctx);
const destinationSearch = await olaPlacesTextSearch(
  { query: "Connaught Place, New Delhi, India", maxResults: 5 },
  ctx
);
const destinationAutocomplete = await olaPlacesAutocomplete(
  { query: "Connaught Place, New Delhi, India" },
  ctx
);
const exactDestinationAutocomplete = await olaPlacesAutocomplete(
  { query: "Connaught Place" },
  ctx
);

console.log(
  JSON.stringify(
    {
      origin,
      destination,
      destinationSearch,
      destinationAutocomplete,
      exactDestinationAutocomplete,
    },
    null,
    2
  )
);

const firstSuggestion = destinationAutocomplete.data?.suggestions.find((suggestion) =>
  suggestion.description.toLowerCase().includes("connaught place")
) ?? destinationAutocomplete.data?.suggestions[0];
if (firstSuggestion) {
  const destinationDetails = await olaPlaceDetails(firstSuggestion.placeId, ctx);
  console.log(JSON.stringify({ destinationDetails }, null, 2));
}

if (origin.data && destination.data) {
  const route = await olaDirections(
    {
      originLat: origin.data.latitude,
      originLng: origin.data.longitude,
      destLat: destination.data.latitude,
      destLng: destination.data.longitude,
      mode: "driving",
    },
    ctx
  );
  console.log(JSON.stringify(route, null, 2));
}

const key = process.env.OLA_MAPS_API_KEY?.trim();
if (key) {
  const params = new URLSearchParams({
    origin: "28.978763,77.69208",
    destination: "28.6347,77.2193",
    mode: "driving",
    api_key: key,
  });
  const rawResponse = await fetch(
    `https://api.olamaps.io/routing/v1/directions?${params.toString()}`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:3000",
        Referer: "http://localhost:3000/",
      },
      body: "{}",
    }
  );
  const raw = await rawResponse.json();
  console.log(
    JSON.stringify(
      {
        status: rawResponse.status,
        topLevelKeys: Object.keys(raw as Record<string, unknown>),
        raw: raw,
      },
      null,
      2
    ).slice(0, 12000)
  );
}
