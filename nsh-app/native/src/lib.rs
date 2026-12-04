//! Native bridge between the NSH UI and the embedded DSH runtime.

mod backend;

use nsh_core::prelude::*;

pub use backend::Backend;

#[native_module("sidekick/native")]
fn native(registry: &mut Registry) {
    registry.module::<Backend>().assets(assets!());
}
