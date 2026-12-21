variable "environment" {
  type    = string
  default = "production"

  validation {
    condition     = contains(["development", "production"], var.environment)
    error_message = "Select development or production."
  }
}

variable "manage_development_realtime" {
  type        = bool
  default     = false
  description = "Create a new development SFU app and TURN key instead of using the existing pair in .dev.vars."
}

locals {
  development  = var.environment == "development"
  service_name = local.development ? "streamlocal-dev" : "streamlocal-prod"
  local_hosts  = ["localhost", "127.0.0.1"]
}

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
  name       = "streamlocal-errors-${var.environment}"
  lifecycle {
    prevent_destroy = true
  }
}

resource "cloudflare_turnstile_widget" "app" {
  account_id = var.account_id
  name       = local.service_name
  mode       = "managed"
  domains    = local.development ? local.local_hosts : [var.hostname]
}

output "client_errors_database_id" {
  value = cloudflare_d1_database.errors.uuid
}

output "turnstile_site_key" {
  value = cloudflare_turnstile_widget.app.sitekey
}

output "turnstile_secret" {
  sensitive = true
  value     = local.development ? cloudflare_turnstile_widget.app.secret : null
}
