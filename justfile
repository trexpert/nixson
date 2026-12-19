set dotenv-load

default:
    @just --list --list-submodules

mod dev 'just/dev.just'
mod docker 'just/docker.just'
