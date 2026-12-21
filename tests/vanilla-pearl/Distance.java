// Two seven-leaf lines and two six-storey scaffolding towers, with and
// without a second support. Power on at t=0 and off after tick 16.
import java.io.*;
import net.minecraft.commands.arguments.blocks.BlockStateParser;
import net.minecraft.core.*;
import net.minecraft.core.registries.Registries;
import net.minecraft.server.level.*;
import net.minecraft.world.level.*;
import net.minecraft.world.level.block.*;
import static net.minecraft.world.level.block.state.properties.BlockStateProperties.*;

class Experiment implements AutoCloseable {
  final ServerLevel w;
  final PrintWriter out;
  int warm, settled, age = -1;
  Experiment(ServerLevel world, String[] args) throws IOException {
    w = world;
    out = new PrintWriter("distance.tsv");
    w.setChunkForced(0,0,true);
    w.getChunk(0,0);
  }
  void put(BlockPos p, String spec) throws Exception {
    var registry = w.registryAccess().lookupOrThrow(Registries.BLOCK);
    var state = BlockStateParser.parseForBlock(registry, "minecraft:"+spec, false).blockState();
    w.setBlock(p, state, Block.UPDATE_KNOWN_SHAPE);
  }
  BlockPos leaves(int i) { return new BlockPos(5,200,3+4*i); }
  BlockPos tower(int i) { return new BlockPos(4+6*i,200,12); }
  void install() throws Exception {
    for (int i=0; i<2; i++) {
      var p = leaves(i);
      put(p.west(3), "sticky_piston[facing=east]");
      put(p.west(2), i==0 ? "oak_log" : "stripped_warped_stem");
      if (i==1) put(p.east(7), "birch_wood");
      for (int j=0;j<7;j++) {
        int distance = i==0 ? 7 : 7-j;
        put(p.east(j), (j%2==0?"oak":"birch")+"_leaves[distance="+distance+",persistent="+(i==0)+"]");
      }
      put(p.south(), "observer[facing=north]");
      put(p.east(5).south(), "observer[facing=north]");
      var q = tower(i);
      put(q.below(), "iron_trapdoor[half=top,facing=north]");
      if (i==0) {
        put(q.west().below(), "glass");
        put(q.west(), "scaffolding[distance=0,bottom=false]");
      }
      for (int j=0;j<6;j++) put(q.above(j),"scaffolding[distance=0,bottom=false]");
      put(q.above(5).south(), "observer[facing=north]");
    }
  }
  void input(boolean on) {
    for (int i=0;i<2;i++) {
      var b = (on ? Blocks.REDSTONE_BLOCK : Blocks.AIR).defaultBlockState();
      w.setBlockAndUpdate(leaves(i).west(4), b);
      w.setBlockAndUpdate(tower(i).below().east(), b);
    }
  }
  void sample() {
    for (int i=0; i<2; i++) {
      var p = leaves(i);
      var q = tower(i);
      String a="", b="", c="";
      for (int j=0;j<7;j++) a+=w.getBlockState(p.east(j)).getValue(LeavesBlock.DISTANCE);
      for (int j=0;j<6;j++) {
        var state = w.getBlockState(q.above(j));
        b+=state.isAir() ? "." : state.getValue(ScaffoldingBlock.DISTANCE).toString();
        c+=state.isAir() ? "." : state.getValue(ScaffoldingBlock.BOTTOM) ? "1" : "0";
      }
      out.println(i+" "+age+" "+a+" "+w.getBlockState(p.south()).getValue(POWERED)
        +" "+w.getBlockState(p.east(5).south()).getValue(POWERED)
        +" "+b+" "+c+" "+w.getBlockState(q.above(5).south()).getValue(POWERED));
    }
  }
  void beforeTick() {
    if (age>=0) return;
    java.util.concurrent.locks.LockSupport.parkNanos(2_000_000);
    if (++warm>5000) throw new IllegalStateException("chunk loading timeout");
    if (warm<30 || !w.areEntitiesActuallyLoadedAndTicking(new ChunkPos(0,0))) return;
    try {
      // Let every onPlace tick finish before the support changes.
      if (settled++ == 0) install();
      if (settled <= 10) return;
      input(true);
      age=0;
      sample();
    } catch (Exception ex) { throw new RuntimeException(ex); }
  }
  boolean step() {
    if (age<0) return false;
    if (++age==16) input(false);
    sample();
    return age>=35;
  }
  boolean clockDuringTrial(){return false;}
  public void close(){out.close();}
}
