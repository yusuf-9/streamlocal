mock_provider "cloudflare" {}

run "production" {
  command = plan
  variables {
    account_id = "00000000000000000000000000000000"
    hostname   = "streamlocal.example.com"
  }
  assert {
    condition = (
      cloudflare_r2_bucket_cors.media.rules[0].allowed.origins == tolist(["https://${var.hostname}"]) &&
      toset(cloudflare_r2_bucket_cors.media.rules[0].allowed.methods) == toset(["GET", "PUT"]) &&
      toset(cloudflare_r2_bucket_cors.media.rules[0].allowed.headers) == toset(["Authorization", "Range", "Cache-Control", "Content-Type"])
    )
    error_message = "Only the application origin and the upload and playback requests should be allowed."
  }
  assert {
    condition = (
      cloudflare_r2_bucket_lifecycle.media.rules[1].enabled &&
      cloudflare_r2_bucket_lifecycle.media.rules[1].conditions.prefix == "rooms/" &&
      cloudflare_r2_bucket_lifecycle.media.rules[1].delete_objects_transition.condition.max_age == 172800
    )
    error_message = "Expire only room objects after two days."
  }
  assert {
    condition     = cloudflare_r2_bucket.media.name == "streamlocal-prod" && cloudflare_d1_database.errors.name == "streamlocal-errors-production"
    error_message = "Resource names must match Wrangler production bindings."
  }
  assert {
    condition     = cloudflare_turnstile_widget.app.domains == tolist([var.hostname])
    error_message = "Restrict Turnstile to the application hostname."
  }
}

run "reject_wildcard" {
  command = plan
  variables {
    account_id = "00000000000000000000000000000000"
    hostname   = "*.example.com"
  }
  expect_failures = [var.hostname]
}

run "production_voice" {
  command = plan
  variables {
    account_id = "00000000000000000000000000000000"
    hostname   = "streamlocal.example.com"
  }
  assert {
    condition     = cloudflare_calls_sfu_app.voice[0].name == "streamlocal-prod" && cloudflare_calls_turn_app.voice[0].name == "streamlocal-prod"
    error_message = "Voice resources must be dedicated to production."
  }
}

run "local_development" {
  command = plan
  variables {
    account_id  = "00000000000000000000000000000000"
    hostname    = "production.example.com"
    environment = "development"
  }
  assert {
    condition = (
      cloudflare_d1_database.errors.name == "streamlocal-errors-development" &&
      cloudflare_r2_bucket.media.name == "streamlocal-test" &&
      cloudflare_turnstile_widget.app.name == "streamlocal-dev" &&
      toset(cloudflare_turnstile_widget.app.domains) == toset(["localhost", "127.0.0.1"]) &&
      toset(cloudflare_r2_bucket_cors.media.rules[0].allowed.origins) == toset(["http://localhost:5173", "http://127.0.0.1:5173"])
    )
    error_message = "Development resources and origins must be isolated from production."
  }
  assert {
    condition     = length(cloudflare_calls_sfu_app.voice) == 0 && length(cloudflare_calls_turn_app.voice) == 0
    error_message = "Reuse the existing development voice pair by default."
  }
}

run "fresh_development_voice" {
  command = plan
  variables {
    account_id                  = "00000000000000000000000000000000"
    hostname                    = "production.example.com"
    environment                 = "development"
    manage_development_realtime = true
  }
  assert {
    condition     = cloudflare_calls_sfu_app.voice[0].name == "streamlocal-dev" && cloudflare_calls_turn_app.voice[0].name == "streamlocal-dev"
    error_message = "New development accounts can opt into a dedicated voice pair."
  }
}

run "development_media_credentials" {
  command = plan
  variables {
    account_id                       = "00000000000000000000000000000000"
    hostname                         = "streamlocal.example.com"
    environment                      = "development"
    managed_media_token_environments = ["development"]
  }
  assert {
    condition = cloudflare_account_token.media[0].policies[0].resources == jsonencode({
      "com.cloudflare.edge.r2.bucket.00000000000000000000000000000000_default_streamlocal-test" = "*"
    })
    error_message = "The application token must only grant access to the selected media bucket."
  }
}
