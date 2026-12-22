// 后端接口封装
import { api } from "../../scripts/api.js";

export const API_BASE = "/prompt_box";

const JSON_HEADERS = { "Content-Type": "application/json" };

export async function requestJson(url, options) {
  // GET 详情/列表不做浏览器缓存，避免回填缩略图后读到旧数据
  const response = await api.fetchApi(url, options || { cache: "no-store" });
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

function jsonRequest(url, method, payload) {
  return requestJson(url, {
    method,
    headers: JSON_HEADERS,
    body: JSON.stringify(payload),
  });
}

export function listPrompts({ keyword, category, tags, sort, groupId }) {
  const params = new URLSearchParams();
  if (keyword) params.set("keyword", keyword);
  if (category) params.set("category", category);
  if (tags?.length) params.set("tags", tags.join(","));
  if (sort) params.set("sort", sort);
  if (groupId) params.set("group_id", String(groupId));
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

export function getVersion() {
  return requestJson(`${API_BASE}/version`);
}

export function getPrompt(id) {
  return requestJson(`${API_BASE}/prompts/${id}`);
}

export function createPrompt(payload) {
  return jsonRequest(`${API_BASE}/prompts`, "POST", payload);
}

export function updatePrompt(id, payload) {
  return jsonRequest(`${API_BASE}/prompts/${id}`, "PUT", payload);
}

export function setPromptFavorite(id, favorite) {
  return jsonRequest(`${API_BASE}/prompts/${id}/favorite`, "PUT", { favorite });
}

export function setPromptThumbnail(id, thumbnail, index = null) {
  const payload = { thumbnail };
  if (index !== null && index !== undefined) payload.index = index;
  return jsonRequest(`${API_BASE}/prompts/${id}/thumbnail`, "PUT", payload);
}

export function setPromptActive(id, index) {
  return jsonRequest(`${API_BASE}/prompts/${id}/active`, "PUT", { index });
}

export function deletePrompt(id) {
  return requestJson(`${API_BASE}/prompts/${id}`, { method: "DELETE" });
}

export function updateGroup(id, payload) {
  return jsonRequest(`${API_BASE}/groups/${id}`, "PUT", payload);
}

export function deleteGroup(id) {
  return requestJson(`${API_BASE}/groups/${id}`, { method: "DELETE" });
}

export function mergeGroup(sourceId, targetId) {
  return jsonRequest(`${API_BASE}/groups/${sourceId}/merge`, "POST", {
    target_id: targetId,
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
