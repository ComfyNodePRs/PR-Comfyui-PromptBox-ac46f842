// 后端接口封装
import { api } from "../../scripts/api.js";

export const API_BASE = "/prompt_box";

const JSON_HEADERS = { "Content-Type": "application/json" };

export async function requestJson(url, options) {
  const response = await api.fetchApi(url, options);
  const text = await response.text();
  let data = {};
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = {};
    }
  }
  if (!response.ok) {
    throw new Error(data.error || `请求失败 (${response.status})`);
  }
  return data;
}

export function listPrompts({ keyword, category, tags, sort }) {
  const params = new URLSearchParams();
  if (keyword) params.set("keyword", keyword);
  if (category) params.set("category", category);
  if (tags?.length) params.set("tags", tags.join(","));
  if (sort) params.set("sort", sort);
  const query = params.toString();
  return requestJson(`${API_BASE}/prompts${query ? `?${query}` : ""}`);
}

export function getCategories() {
  return requestJson(`${API_BASE}/categories`);
}

export function getGroups() {
  return requestJson(`${API_BASE}/groups`);
}

export function getTags() {
  return requestJson(`${API_BASE}/tags`);
}

export function getStats() {
  return requestJson(`${API_BASE}/stats`);
}

export function createPrompt(payload) {
  return requestJson(`${API_BASE}/prompts`, {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify(payload),
  });
}

export function updatePrompt(id, payload) {
  return requestJson(`${API_BASE}/prompts/${id}`, {
    method: "PUT",
    headers: JSON_HEADERS,
    body: JSON.stringify(payload),
  });
}

export function setPromptFavorite(id, favorite) {
  return requestJson(`${API_BASE}/prompts/${id}/favorite`, {
    method: "PUT",
    headers: JSON_HEADERS,
    body: JSON.stringify({ favorite }),
  });
}

export function deletePrompt(id) {
  return requestJson(`${API_BASE}/prompts/${id}`, { method: "DELETE" });
}

export function updateGroup(id, payload) {
  return requestJson(`${API_BASE}/groups/${id}`, {
    method: "PUT",
    headers: JSON_HEADERS,
    body: JSON.stringify(payload),
  });
}

export function deleteGroup(id) {
  return requestJson(`${API_BASE}/groups/${id}`, { method: "DELETE" });
}

export function mergeGroup(sourceId, targetId) {
  return requestJson(`${API_BASE}/groups/${sourceId}/merge`, {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify({ target_id: targetId }),
  });
}

export function uploadImage(file) {
  const form = new FormData();
  form.append("file", file);
  return requestJson(`${API_BASE}/upload`, { method: "POST", body: form });
}

export function cleanupThumbnails() {
  return requestJson(`${API_BASE}/thumbnails/cleanup`, { method: "POST" });
}
