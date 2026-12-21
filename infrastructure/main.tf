variable "account_id" {
  type = string
  validation {
    condition     = can(regex("^[0-9a-f]{32}$", var.account_id))
    error_message = "Use the 32-character Cloudflare account ID."
  }
}

variable "hostname" {
  type = string
  validation {
    condition     = can(regex("^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$", var.hostname))
    error_message = "Provide a single DNS hostname without a scheme, port or path."
  }
}

resource "cloudflare_d1_database" "errors" {
  account_id = var.account_id
  name       = "streamlocal-errors-production"
  lifecycle {
    prevent_destroy = true
  }
}

resource "cloudflare_turnstile_widget" "app" {
  account_id = var.account_id
  name       = "streamlocal-prod"
  mode       = "managed"
  domains    = [var.hostname]
}

output "client_errors_database_id" {
  value = cloudflare_d1_database.errors.uuid
}

output "turnstile_site_key" {
  value = cloudflare_turnstile_widget.app.sitekey
}
