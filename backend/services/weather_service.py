"""
Indian seasonal climate and weather dynamics service.
Provides accurate seasonal models for Monsoon, Himalayan Winter, Autumn, and Summer escapes.
"""

from typing import Dict, Any, Optional
import urllib.request
import json
from ..data.destinations import DESTINATIONS
from ..models.schemas import WeatherInfo

WMO_WEATHER_CODES = {
    0: ("Clear Sky", "clear", "☀️"),
    1: ("Mainly Clear", "clear", "🌤️"),
    2: ("Partly Cloudy", "cloudy", "⛅"),
    3: ("Overcast", "cloudy", "☁️"),
    45: ("Foggy", "fog", "🌫️"),
    48: ("Depositing Rime Fog", "fog", "🌫️"),
    51: ("Light Drizzle", "rain", "🌦️"),
    53: ("Moderate Drizzle", "rain", "🌦️"),
    55: ("Dense Drizzle", "rain", "🌧️"),
    61: ("Slight Rain", "rain", "🌧️"),
    63: ("Moderate Rain", "rain", "🌧️"),
    65: ("Heavy Rain", "heavy_rain", "⛈️"),
    71: ("Slight Snowfall", "snow", "🌨️"),
    73: ("Moderate Snowfall", "snow", "❄️"),
    75: ("Heavy Snowfall", "snow", "❄️"),
    80: ("Rain Showers", "rain", "🌧️"),
    81: ("Moderate Showers", "heavy_rain", "⛈️"),
    82: ("Violent Showers", "heavy_rain", "⛈️"),
    95: ("Thunderstorm", "heavy_rain", "⛈️"),
}

DEST_COORDS = {
    "delhi-manali": (32.2396, 77.1887),
    "mumbai-goa": (15.2993, 74.1240),
    "rishikesh-chopta": (30.4872, 79.2226),
    "rajasthan-circuit": (26.9124, 75.7873),
    "kerala-backwaters": (9.4981, 76.3388),
    "bengaluru-coorg": (12.3375, 75.8069),
    "varanasi-ayodhya": (25.3176, 82.9739),
    "meghalaya-explorer": (25.2702, 91.7323),
    "leh-ladakh": (34.1526, 77.5771),
    "darjeeling-sikkim": (27.0360, 88.2627),
    "udaipur-mountabu": (24.5854, 73.7125),
}

SEASON_DISPLAY_NAMES = {
    "monsoon": "Monsoon Rains & Misty Ghats (Jul - Sep)",
    "winter": "Crisp Winter & Snow Bound (Nov - Feb)",
    "autumn": "Golden Autumn & Festivals (Oct - Nov)",
    "summer": "Pleasant Summer Escapes (Mar - Jun)"
}

class WeatherService:
    @staticmethod
    def get_weather_for_destination(dest_id: str, season: str = "monsoon") -> WeatherInfo:
        season_clean = season.lower().strip()
        if season_clean not in ["monsoon", "winter", "autumn", "summer"]:
            season_clean = "monsoon"

        target_dest = None
        for d in DESTINATIONS:
            if d["id"] == dest_id:
                target_dest = d
                break

        if not target_dest:
            target_dest = DESTINATIONS[0]

        seasons_data = target_dest.get("seasons", {})
        s_data = seasons_data.get(season_clean, seasons_data.get("monsoon", {}))

        return WeatherInfo(
            season=season_clean,
            season_display=SEASON_DISPLAY_NAMES.get(season_clean, season_clean.capitalize()),
            temp_range=s_data.get("temp_range", "18°C to 28°C"),
            rainfall_level=s_data.get("rainfall", "Moderate"),
            vibe_summary=s_data.get("vibe_summary", "Pleasant weather with refreshing mountain breezes."),
            advisories=s_data.get("advisories", ["Check local road conditions prior to departure"]),
            what_to_pack=s_data.get("what_to_pack", ["Comfortable clothes", "Walking shoes", "Personal meds"])
        )

    @staticmethod
    def get_live_weather_by_coords(lat: float, lon: float, label: str = "Destination") -> Dict[str, Any]:
        """
        Fetches real-time weather from Open-Meteo (free, no API key required).
        """
        url = (
            f"https://api.open-meteo.com/v1/forecast"
            f"?latitude={lat}&longitude={lon}"
            f"&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m"
            f"&timezone=Asia%2FKolkata"
        )
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "SafarnamaTravelApp/1.0"})
            with urllib.request.urlopen(req, timeout=3.5) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            curr = data.get("current", {})
            wmo = int(curr.get("weather_code", 0))
            desc, cond, emoji = WMO_WEATHER_CODES.get(wmo, ("Partly Cloudy", "cloudy", "⛅"))
            return {
                "source": "Open-Meteo Live",
                "is_live": True,
                "location": label,
                "latitude": lat,
                "longitude": lon,
                "temperature_c": round(float(curr.get("temperature_2m", 24.0)), 1),
                "feels_like_c": round(float(curr.get("apparent_temperature", 24.0)), 1),
                "humidity_pct": int(curr.get("relative_humidity_2m", 55)),
                "wind_kmh": round(float(curr.get("wind_speed_10m", 8.0)), 1),
                "precipitation_mm": round(float(curr.get("precipitation", 0.0)), 1),
                "condition_text": desc,
                "condition_key": cond,
                "emoji": emoji,
                "observed_at": curr.get("time", "")
            }
        except Exception as e:
            return {
                "source": "Estimated (Offline Fallback)",
                "is_live": False,
                "location": label,
                "latitude": lat,
                "longitude": lon,
                "temperature_c": 24.0,
                "feels_like_c": 24.0,
                "humidity_pct": 55,
                "wind_kmh": 10.0,
                "precipitation_mm": 0.0,
                "condition_text": "Pleasant",
                "condition_key": "clear",
                "emoji": "🌤️",
                "observed_at": "",
                "error": str(e)
            }

    @staticmethod
    def get_live_weather_for_destination(dest_id: str) -> Dict[str, Any]:
        lat, lon = DEST_COORDS.get(dest_id, (28.6139, 77.2090))
        dest_name = dest_id
        for d in DESTINATIONS:
            if d["id"] == dest_id:
                dest_name = d["name"]
                break
        return WeatherService.get_live_weather_by_coords(lat, lon, label=dest_name)

