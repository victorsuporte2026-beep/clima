const CONFIG = {
  locationQuery: "Vila Leopoldina, São Paulo, Brasil",
  displayTitle: "PREVISÃO DO TEMPO - VILA LEOPOLDINA",
  phone: "(11) 9 3334-7355",
  footerLabel: "ANUNCIE AQUI",
  backgroundImage: "",
  updateIntervalMinutes: 30,
  cacheKey: "weather-panel-cache-v2",
  geocodingUrl: "https://geocoding-api.open-meteo.com/v1/search",
  forecastUrl: "https://api.open-meteo.com/v1/forecast",
  sourceLabel: "Fonte: Open-Meteo",
  fallbackCoordinates: {
    latitude: -23.517,
    longitude: -46.729,
    fullName: "Vila Leopoldina, São Paulo, Brasil"
  },
  geocodingQueries: [
    "Vila Leopoldina, São Paulo, Brasil",
    "Vila Leopoldina São Paulo Brazil",
    "Vila Leopoldina São Paulo",
    "Lapa São Paulo Brazil",
    "São Paulo Brazil"
  ]
};

const titleEl = document.getElementById("page-title");
const footerTextEl = document.getElementById("footer-text");
const forecastListEl = document.getElementById("forecast-list");
const sourceCreditEl = document.getElementById("source-credit");
const lastUpdateEl = document.getElementById("last-update");
const errorStateEl = document.getElementById("error-state");

const weekdayFormatter = new Intl.DateTimeFormat("pt-BR", {
  weekday: "long"
});

let intervalId = null;
let midnightRefreshTimeoutId = null;

init();

function init() {
  applyStaticContent();
  loadWeather();
  intervalId = window.setInterval(loadWeather, CONFIG.updateIntervalMinutes * 60 * 1000);
  scheduleMidnightRefresh();

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      loadWeather();
      scheduleMidnightRefresh();
    }
  });
}

function applyStaticContent() {
  titleEl.textContent = CONFIG.displayTitle;
  footerTextEl.textContent = `${CONFIG.phone}  -  ${CONFIG.footerLabel}`;
  sourceCreditEl.textContent = CONFIG.sourceLabel;

  if (CONFIG.backgroundImage && CONFIG.backgroundImage.trim()) {
    document.documentElement.style.setProperty(
      "--background-image",
      `url("${CONFIG.backgroundImage.trim()}")`
    );
  }
}

function scheduleMidnightRefresh() {
  if (midnightRefreshTimeoutId) {
    window.clearTimeout(midnightRefreshTimeoutId);
  }

  const now = new Date();
  const nextMidnight = new Date(now);
  nextMidnight.setHours(24, 0, 5, 0);

  const delay = nextMidnight.getTime() - now.getTime();

  midnightRefreshTimeoutId = window.setTimeout(async () => {
    await loadWeather();
    scheduleMidnightRefresh();
  }, delay);
}

async function loadWeather() {
  try {
    setStatus("Atualizando...");

    const coordinates = await fetchCoordinates();
    const weatherData = await fetchForecast(coordinates.latitude, coordinates.longitude);

    const payload = {
      locationName: coordinates.fullName,
      latitude: coordinates.latitude,
      longitude: coordinates.longitude,
      timezone: weatherData.timezone || "America/Sao_Paulo",
      daily: weatherData.daily,
      fetchedAt: new Date().toISOString(),
      fromFallback: coordinates.fromFallback === true
    };

    saveCache(payload);
    renderForecast(payload);

    const fallbackNote = payload.fromFallback ? " • localização aproximada" : "";
    setStatus(`Última atualização: ${formatDateTime(payload.fetchedAt)}${fallbackNote}`);
  } catch (error) {
    console.error("Falha ao carregar clima:", error);

    const cachedData = getCache();

    if (cachedData) {
      renderForecast(cachedData);
      setStatus(`Última atualização: ${formatDateTime(cachedData.fetchedAt)} • exibindo cache`);
      return;
    }

    renderEmptyState();
    setStatus("Sem dados disponíveis no momento");
  }
}

async function fetchCoordinates() {
  for (const query of CONFIG.geocodingQueries) {
    try {
      const result = await tryGeocodingQuery(query);
      if (result) {
        return result;
      }
    } catch (error) {
      console.warn(`Geocoding falhou para "${query}":`, error);
    }
  }

  return {
    ...CONFIG.fallbackCoordinates,
    fromFallback: true
  };
}

async function tryGeocodingQuery(query) {
  const url = new URL(CONFIG.geocodingUrl);
  url.searchParams.set("name", query);
  url.searchParams.set("count", "10");
  url.searchParams.set("language", "pt");
  url.searchParams.set("format", "json");

  const response = await fetch(url.toString());

  if (!response.ok) {
    throw new Error(`Erro no geocoding: ${response.status}`);
  }

  const data = await response.json();
  const results = Array.isArray(data.results) ? data.results : [];

  if (!results.length) {
    return null;
  }

  const bestMatch = chooseBestGeocodingMatch(results, query);

  if (!bestMatch) {
    return null;
  }

  return {
    latitude: Number(bestMatch.latitude),
    longitude: Number(bestMatch.longitude),
    fullName: [bestMatch.name, bestMatch.admin1, bestMatch.country].filter(Boolean).join(", "),
    fromFallback: false
  };
}

function chooseBestGeocodingMatch(results, originalQuery) {
  const normalizedQuery = normalizeText(originalQuery);

  const scored = results
    .map((item) => {
      const haystack = normalizeText(
        [item.name, item.admin1, item.admin2, item.admin3, item.admin4, item.country]
          .filter(Boolean)
          .join(" ")
      );

      let score = 0;

      if (haystack.includes("vila leopoldina")) score += 10;
      if (haystack.includes("sao paulo")) score += 6;
      if (haystack.includes("brazil") || haystack.includes("brasil")) score += 3;
      if (normalizedQuery.includes("lapa") && haystack.includes("lapa")) score += 2;
      if (item.latitude && item.longitude) score += 1;

      return { item, score };
    })
    .sort((a, b) => b.score - a.score);

  if (!scored.length) {
    return null;
  }

  if (scored[0].score <= 0) {
    return results[0];
  }

  return scored[0].item;
}

async function fetchForecast(latitude, longitude) {
  const url = new URL(CONFIG.forecastUrl);
  url.searchParams.set("latitude", latitude);
  url.searchParams.set("longitude", longitude);
  url.searchParams.set("daily", "weather_code,temperature_2m_min,temperature_2m_max");
  url.searchParams.set("timezone", "auto");
  url.searchParams.set("forecast_days", "7");
  url.searchParams.set("temperature_unit", "celsius");

  const response = await fetch(url.toString());

  if (!response.ok) {
    throw new Error(`Erro na previsão: ${response.status}`);
  }

  const data = await response.json();

  if (
    !data.daily ||
    !data.daily.time ||
    !data.daily.temperature_2m_min ||
    !data.daily.temperature_2m_max
  ) {
    throw new Error("Resposta de previsão incompleta");
  }

  return data;
}

function renderForecast(payload) {
  const { daily } = payload;
  const days = daily.time || [];
  const minimums = daily.temperature_2m_min || [];
  const maximums = daily.temperature_2m_max || [];
  const weatherCodes = daily.weather_code || [];

  forecastListEl.innerHTML = "";
  errorStateEl.classList.add("hidden");
  forecastListEl.classList.remove("hidden");

  days.slice(0, 7).forEach((dateString, index) => {
    const rowEl = document.createElement("article");
    rowEl.className = "forecast-row";
    rowEl.setAttribute("role", "listitem");

    const dayWrapEl = document.createElement("div");
    dayWrapEl.className = "forecast-row__day-wrap";

    const dayNameEl = document.createElement("span");
    dayNameEl.className = "forecast-row__day";
    dayNameEl.textContent = formatWeekday(dateString);

    const dayDateEl = document.createElement("span");
    dayDateEl.className = "forecast-row__date";
    dayDateEl.textContent = formatShortDate(dateString);

    const minWrapEl = document.createElement("div");
    minWrapEl.className = "forecast-row__min-wrap";

    const iconEl = document.createElement("span");
    iconEl.className = "forecast-row__icon";
    iconEl.textContent = getWeatherEmoji(weatherCodes[index]);
    iconEl.setAttribute("aria-label", getWeatherLabel(weatherCodes[index]));
    iconEl.title = getWeatherLabel(weatherCodes[index]);

    const minEl = document.createElement("span");
    minEl.className = "forecast-row__min";
    minEl.textContent = formatTemperature(minimums[index]);

    const lineEl = document.createElement("span");
    lineEl.className = "forecast-row__line";
    lineEl.setAttribute("aria-hidden", "true");

    const maxEl = document.createElement("span");
    maxEl.className = "forecast-row__max";
    maxEl.textContent = formatTemperature(maximums[index]);

    dayWrapEl.append(dayNameEl, dayDateEl);
    minWrapEl.append(iconEl, minEl);
    rowEl.append(dayWrapEl, minWrapEl, lineEl, maxEl);
    forecastListEl.appendChild(rowEl);
  });
}

function renderEmptyState() {
  forecastListEl.innerHTML = "";
  forecastListEl.classList.add("hidden");
  errorStateEl.classList.remove("hidden");
}

function formatWeekday(isoDate) {
  const [year, month, day] = isoDate.split("-").map(Number);
  const safeDate = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  const formatted = weekdayFormatter.format(safeDate);
  return formatted.charAt(0).toUpperCase() + formatted.slice(1);
}

function formatShortDate(isoDate) {
  const [year, month, day] = isoDate.split("-").map(Number);
  const safeDate = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  const dayValue = String(safeDate.getUTCDate()).padStart(2, "0");
  const monthValue = String(safeDate.getUTCMonth() + 1).padStart(2, "0");
  return `${dayValue}/${monthValue}`;
}

function formatTemperature(value) {
  if (typeof value !== "number") {
    return "--°";
  }

  return `${Math.round(value)}°`;
}

function getWeatherEmoji(code) {
  if (code === 0) return "☀️";
  if ([1, 2].includes(code)) return "⛅";
  if (code === 3) return "☁️";
  if ([45, 48].includes(code)) return "🌫️";
  if ([51, 53, 55, 56, 57].includes(code)) return "🌦️";
  if ([61, 63, 65, 66, 67, 80, 81, 82].includes(code)) return "🌧️";
  if ([71, 73, 75, 77, 85, 86].includes(code)) return "❄️";
  if ([95, 96, 99].includes(code)) return "⛈️";
  return "🌤️";
}

function getWeatherLabel(code) {
  if (code === 0) return "Céu limpo";
  if ([1, 2].includes(code)) return "Parcialmente nublado";
  if (code === 3) return "Nublado";
  if ([45, 48].includes(code)) return "Neblina";
  if ([51, 53, 55, 56, 57].includes(code)) return "Garoa";
  if ([61, 63, 65, 66, 67, 80, 81, 82].includes(code)) return "Chuva";
  if ([71, 73, 75, 77, 85, 86].includes(code)) return "Neve";
  if ([95, 96, 99].includes(code)) return "Tempestade";
  return "Tempo variado";
}

function formatDateTime(isoString) {
  return new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "short",
    timeStyle: "short"
  }).format(new Date(isoString));
}

function normalizeText(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function saveCache(payload) {
  try {
    localStorage.setItem(CONFIG.cacheKey, JSON.stringify(payload));
  } catch (error) {
    console.warn("Não foi possível salvar cache:", error);
  }
}

function getCache() {
  try {
    const raw = localStorage.getItem(CONFIG.cacheKey);
    return raw ? JSON.parse(raw) : null;
  } catch (error) {
    console.warn("Não foi possível ler cache:", error);
    return null;
  }
}

function setStatus(text) {
  if (lastUpdateEl) {
    lastUpdateEl.textContent = text;
  }
}