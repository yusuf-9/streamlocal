variable "managed_media_token_environments" {
  type        = set(string)
  default     = []
  description = "Environments where Terraform creates a dedicated R2 media token."
  validation {
    condition     = length(setsubtract(var.managed_media_token_environments, ["development", "production"])) == 0
    error_message = "Use development or production for managed media tokens."
  }
}

locals {
  manage_media_token = contains(var.managed_media_token_environments, var.environment)
}

# Grant object access only to this environment's media bucket. The Terraform
# state bucket and the other environment are outside this policy.
resource "cloudflare_account_token" "media" {
  count      = local.manage_media_token ? 1 : 0
  account_id = var.account_id
  name       = "streamlocal-${var.environment}-media-terraform"
  policies = [{
    effect = "allow"
    # Workers R2 Storage Bucket Item Write, published at
    # https://developers.cloudflare.com/basin-catalog/manage-catalogs/
    permission_groups = [{ id = "2efd5506f9c8494dacb1fa10a3e7d5b6" }]
    resources = jsonencode({
      "com.cloudflare.edge.r2.bucket.${var.account_id}_default_${cloudflare_r2_bucket.media.name}" = "*"
    })
  }]

  lifecycle {
    prevent_destroy = true
    postcondition {
      condition     = try(length(self.value) > 0, false)
      error_message = "The managed token has no secret value. Do not import an existing media token."
    }
  }
}

output "media_credentials" {
  sensitive = true
  value = local.manage_media_token ? {
    R2_ACCESS_KEY_ID     = cloudflare_account_token.media[0].id
    R2_SECRET_ACCESS_KEY = sha256(cloudflare_account_token.media[0].value)
  } : null
}
