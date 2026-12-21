import ts from "typescript";

function property(object, name) {
  const matches = object?.properties?.filter(
    (entry) => entry.name?.text === name,
  );
  if (matches?.length !== 1)
    throw new Error("Expected one Wrangler property: " + name);
  return matches[0].initializer;
}

function databaseId(config) {
  const databases = property(config, "d1_databases").elements;
  const matches = databases.filter(
    (db) => property(db, "binding").text === "CLIENT_ERRORS",
  );
  if (matches.length !== 1)
    throw new Error("Expected one CLIENT_ERRORS binding.");
  return property(matches[0], "database_id");
}

/**
 * Wrangler's default and named development bindings share one database.
 * Patch only selected IDs and the public site key, preserving JSONC comments,
 * the other environment and trailing commas.
 */
export function updateBindings(source, environment, id, siteKey) {
  const file = ts.parseJsonText("wrangler.jsonc", source);
  if (file.parseDiagnostics.length) throw new Error("Invalid wrangler.jsonc.");
  const root = file.statements[0].expression;
  const selected = property(property(root, "env"), environment);
  const settings = property(property(selected, "vars"), "APP_SETTINGS");
  const edits = [
    ...(environment === "development" ? [[databaseId(root), id]] : []),
    [databaseId(selected), id],
    [property(settings, "TURNSTILE_SITE_KEY"), siteKey],
  ];
  let result = source;
  for (const [node, value] of edits.sort(([a], [b]) => b.end - a.end)) {
    if (!ts.isStringLiteral(node) || typeof value !== "string" || !value)
      throw new Error("Invalid development binding.");
    result =
      result.slice(0, node.getStart(file)) +
      JSON.stringify(value) +
      result.slice(node.end);
  }
  return result;
}
