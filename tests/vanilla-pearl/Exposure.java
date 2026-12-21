// Measure the fraction of clear rays without breaking the test blocks.
// Each group uses the same explosion center for pearls at different heights.
import java.io.*;
import net.minecraft.commands.arguments.blocks.BlockStateParser;
import net.minecraft.core.BlockPos;
import net.minecraft.core.registries.Registries;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.world.entity.*;
import net.minecraft.world.level.*;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.phys.Vec3;

class Experiment implements AutoCloseable {
  final ServerLevel w;
  boolean done;
  Experiment(ServerLevel world, String[] args) {
    w = world;
    w.setChunkForced(0,0,true);
    w.getChunk(0,0);
  }
  void beforeTick() {
    var specs = new String[]{
      "nether_brick_fence[east=true,west=true]",
      "scaffolding[distance=0,bottom=false]",
      "scaffolding[distance=1,bottom=true]"
    };
    try (var out = new PrintWriter("exposure.tsv")) {
      var registry = w.registryAccess().lookupOrThrow(Registries.BLOCK);
      var pearl = EntityTypes.ENDER_PEARL.create(w,EntitySpawnReason.TRIGGERED);
      for (var spec : specs) {
        var state = BlockStateParser.parseForBlock(registry,"minecraft:"+spec,false).blockState();
        w.setBlock(new BlockPos(6,200,8),state,Block.UPDATE_KNOWN_SHAPE);
        for (var y : new double[]{200.05,200.92,201.25}) {
          var center = new Vec3(5.5,y,8.5);
          for (var foot : new double[]{199.75,200.0,200.8,201.0,201.25}) {
            pearl.setPos(7.5,foot,8.5);
            out.println(spec+" "+y+" "+foot+" "+ServerExplosion.getSeenPercent(center,pearl));
          }
        }
      }
      done = true;
    } catch(Exception e) {throw new RuntimeException(e);}
  }
  boolean step() {return done;}
  boolean clockDuringTrial() {return false;}
  public void close() {}
}
